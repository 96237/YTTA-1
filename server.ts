import express from 'express';
import path from 'path';
import dns from 'dns';
import { fileURLToPath } from 'url';
import { Readable } from 'stream';
import * as cheerio from 'cheerio';
import { createServer as createViteServer } from 'vite';
import { registerYouTubeRoutes } from './server/youtube.ts';

const __filename = fileURLToPath(import.meta.url);
const __dirname = path.dirname(__filename);

const app = express();
const PORT = 3000;

app.use('/api/proxy', express.raw({ type: '*/*', limit: '15mb' }));
app.use(express.json({ limit: '5mb' }));
app.use(express.urlencoded({ extended: true, limit: '5mb' }));
app.use(express.text({ type: 'text/plain', limit: '5mb' }));

// Only purge bloated leftover non-auth cookies if the Cookie header grows large, preserving AI Studio/security cookies
app.use((req, res, next) => {
  const rawCookie = req.headers.cookie;
  if (rawCookie && rawCookie.length > 3500) {
    const isHttps = req.secure || req.headers['x-forwarded-proto'] === 'https';
    const suffix = isHttps ? '; Path=/; Max-Age=0; SameSite=None; Secure' : '; Path=/; Max-Age=0';
    let addedBytes = 0;
    for (const part of rawCookie.split(';')) {
      const trimmed = part.trim();
      if (!trimmed) continue;
      const eqIdx = trimmed.indexOf('=');
      const name = (eqIdx > -1 ? trimmed.slice(0, eqIdx) : trimmed).trim();
      if (
        !name ||
        name === '__proxy_last_origin' ||
        /^(__secure-|__host-|__proxy_)/i.test(name) ||
        /(aistudio|oauth|auth|iap|csrf)/i.test(name)
      ) {
        continue;
      }
      const clearHeader = `${name}=${suffix}`;
      if (addedBytes + clearHeader.length > 2400) break;
      res.append('Set-Cookie', clearHeader);
      addedBytes += clearHeader.length;
    }
  }
  next();
});

// SSRF Protection: Check if IP is private or restricted
function isPrivateIP(ip: string): boolean {
  // IPv4 checks
  if (ip.startsWith('127.') || ip.startsWith('0.') || ip === '0.0.0.0') return true;
  if (ip.startsWith('10.')) return true;
  if (ip.startsWith('192.168.')) return true;
  if (ip.startsWith('169.254.')) return true; // Link-local & cloud metadata
  if (ip.startsWith('100.64.')) return true; // Carrier-grade NAT
  
  // 172.16.0.0 – 172.31.255.255
  const parts = ip.split('.').map(Number);
  if (parts.length === 4 && parts[0] === 172 && parts[1] >= 16 && parts[1] <= 31) {
    return true;
  }

  // IPv6 checks
  if (ip === '::1' || ip === '::' || ip.startsWith('fe80:') || ip.startsWith('fc00:') || ip.startsWith('fd00:')) {
    return true;
  }

  return false;
}

// Robust Cookie Jar for managing cross-origin proxy sessions, auth tokens, and age-gates
interface CookieEntry {
  value: string;
  path: string;
  expires?: number;
  httpOnly?: boolean;
}

class ProxyCookieJar {
  private jar: Map<string, Map<string, CookieEntry>> = new Map();

  setCookie(domain: string, setCookieHeader: string) {
    if (!setCookieHeader) return;
    const parts = setCookieHeader.split(';').map((s) => s.trim());
    if (parts.length === 0) return;
    const [nameVal] = parts;
    const eqIdx = nameVal.indexOf('=');
    if (eqIdx === -1) return;
    const name = nameVal.slice(0, eqIdx).trim();
    const value = nameVal.slice(eqIdx + 1).trim();

    let cookieDomain = domain.toLowerCase().replace(/^\./, '');
    let path = '/';
    let expires: number | undefined;
    let httpOnly = false;

    for (const p of parts.slice(1)) {
      const [k, v] = p.split('=');
      const keyLower = k ? k.toLowerCase().trim() : '';
      if (keyLower === 'domain' && v) {
        cookieDomain = v.toLowerCase().trim().replace(/^\./, '');
      } else if (keyLower === 'path' && v) {
        path = v.trim();
      } else if (keyLower === 'max-age' && v) {
        const secs = parseInt(v, 10);
        if (!isNaN(secs)) {
          expires = Date.now() + secs * 1000;
        }
      } else if (keyLower === 'expires' && v) {
        const t = Date.parse(v);
        if (!isNaN(t)) {
          expires = t;
        }
      } else if (keyLower === 'httponly') {
        httpOnly = true;
      }
    }

    if (expires !== undefined && expires <= Date.now()) {
      this.jar.get(cookieDomain)?.delete(name);
      return;
    }

    if (!this.jar.has(cookieDomain)) {
      this.jar.set(cookieDomain, new Map());
    }
    const domainMap = this.jar.get(cookieDomain)!;
    if (domainMap.size >= 50 && !domainMap.has(name)) {
      const oldestKey = domainMap.keys().next().value;
      if (oldestKey !== undefined) domainMap.delete(oldestKey);
    }
    domainMap.set(name, { value, path, expires, httpOnly });
  }

  getCookieHeader(targetUrlStr: string): string {
    try {
      const targetUrl = new URL(targetUrlStr);
      const host = targetUrl.hostname.toLowerCase();
      const pathname = targetUrl.pathname || '/';
      const now = Date.now();
      const matched = new Map<string, string>();

      for (const [domain, cookieMap] of this.jar.entries()) {
        if (host === domain || host.endsWith('.' + domain)) {
          for (const [name, entry] of cookieMap.entries()) {
            if (entry.expires && entry.expires < now) {
              cookieMap.delete(name);
              continue;
            }
            if (pathname.startsWith(entry.path) || entry.path === '/') {
              matched.set(name, entry.value);
            }
          }
        }
      }

      const pairs: string[] = [];
      let totalLen = 0;
      for (const [name, val] of matched.entries()) {
        const pair = `${name}=${val}`;
        if (totalLen + pair.length + 2 > 4096) break;
        pairs.push(pair);
        totalLen += pair.length + 2;
      }
      return pairs.join('; ');
    } catch {
      return '';
    }
  }

  getClientVisibleCookies(targetUrlStr: string): Record<string, string> {
    const out: Record<string, string> = {};
    try {
      const targetUrl = new URL(targetUrlStr);
      const host = targetUrl.hostname.toLowerCase();
      const pathname = targetUrl.pathname || '/';
      const now = Date.now();

      for (const [domain, cookieMap] of this.jar.entries()) {
        if (host === domain || host.endsWith('.' + domain)) {
          for (const [name, entry] of cookieMap.entries()) {
            if (entry.expires && entry.expires < now) {
              cookieMap.delete(name);
              continue;
            }
            if (!entry.httpOnly && (pathname.startsWith(entry.path) || entry.path === '/')) {
              out[name] = entry.value;
            }
          }
        }
      }
    } catch {}
    return out;
  }
}

const globalCookieJar = new ProxyCookieJar();

// Validate URL & DNS lookup for SSRF
async function validateTargetUrl(rawUrl: string, hostHeader?: string): Promise<{ valid: boolean; error?: string; url?: URL }> {
  try {
    let normalized = rawUrl.trim();
    if (!normalized.startsWith('http://') && !normalized.startsWith('https://')) {
      normalized = 'https://' + normalized;
    }

    const parsed = new URL(normalized);

    if (parsed.protocol !== 'http:' && parsed.protocol !== 'https:') {
      return { valid: false, error: 'Hanya protokol HTTP dan HTTPS yang diperbolehkan.' };
    }

    let hostname = parsed.hostname.toLowerCase();

    // Auto-correct common typos and domains (e.g. duckduck.go -> duckduckgo.com)
    const domainFixes: Record<string, string> = {
      'duckduck.go': 'duckduckgo.com',
      'duckduck': 'duckduckgo.com',
      'duck.go': 'duckduckgo.com',
      'duck.com': 'duckduckgo.com',
      'ddg.gg': 'duckduckgo.com',
      'google.co': 'google.com',
      'youtub.com': 'youtube.com',
      'tik-tok.com': 'tiktok.com',
    };
    if (domainFixes[hostname]) {
      const fixedHost = domainFixes[hostname];
      parsed.hostname = fixedHost;
      parsed.host = fixedHost;
      hostname = fixedHost;
    }

    // Unwrap Bing click-tracker URLs (/ck/a?...&u=a1...) directly to destination URL
    if ((hostname === 'bing.com' || hostname === 'www.bing.com') && parsed.pathname === '/ck/a') {
      const uParam = parsed.searchParams.get('u');
      if (uParam && uParam.startsWith('a1')) {
        try {
          const decoded = Buffer.from(uParam.slice(2), 'base64url').toString('utf8');
          if (decoded.startsWith('http://') || decoded.startsWith('https://')) {
            return validateTargetUrl(decoded, hostHeader);
          }
        } catch {}
      }
    }

    // Route DuckDuckGo landing/root to the official white HTML edition while preserving challenge (/anomaly.js) & asset endpoints
    if (hostname === 'duckduckgo.com' || hostname === 'www.duckduckgo.com' || hostname === 'html.duckduckgo.com') {
      if (parsed.pathname === '/api/proxy') {
        const q = parsed.searchParams.get('q');
        return validateTargetUrl(
          q ? `https://html.duckduckgo.com/html/?q=${encodeURIComponent(q)}` : `https://html.duckduckgo.com/html/`,
          hostHeader
        );
      }
      if (parsed.pathname === '/l/' || parsed.pathname === '/l') {
        const directUrl = parsed.searchParams.get('uddg');
        if (directUrl) {
          return validateTargetUrl(directUrl, hostHeader);
        }
      }
      if (hostname !== 'html.duckduckgo.com' && (parsed.pathname === '/' || parsed.pathname === '')) {
        const q = parsed.searchParams.get('q');
        return validateTargetUrl(
          q ? `https://html.duckduckgo.com/html/?q=${encodeURIComponent(q)}` : `https://html.duckduckgo.com/html/`,
          hostHeader
        );
      }
    }

    // Prevent proxying the proxy server itself (loop prevention)
    if (hostHeader) {
      const currentHost = hostHeader.split(':')[0].toLowerCase();
      if (hostname === currentHost) {
        return { valid: false, error: 'Tidak dapat mem-proxy domain server proxy itu sendiri (mencegah loop rekursif).' };
      }
    }

    // Deny local/internal hostnames
    if (
      hostname === 'localhost' ||
      hostname.endsWith('.localhost') ||
      hostname.endsWith('.local') ||
      hostname.endsWith('.internal') ||
      hostname === 'metadata.google.internal' ||
      hostname.includes('metadata')
    ) {
      return { valid: false, error: 'Akses ke domain internal atau localhost dibatasi untuk keamanan.' };
    }

    // Resolve IP address and check for SSRF
    const lookup = await dns.promises.lookup(hostname);
    if (isPrivateIP(lookup.address)) {
      return { valid: false, error: 'Akses ke alamat IP lokal/privat (' + lookup.address + ') diblokir untuk keamanan.' };
    }

    return { valid: true, url: parsed };
  } catch (err: any) {
    return { valid: false, error: 'Format URL tidak valid: ' + (err?.message || 'Error') };
  }
}

// Script injected into proxied HTML pages to intercept internal link clicks, forms, fetch, XHR, postMessage, and video playback
function createInjectedScript(
  targetBaseUrl: string,
  isStandalone: boolean,
  initialClientCookies: Record<string, string> = {}
): string {
  return `
<script>
(function() {
  var TARGET_BASE = ${JSON.stringify(targetBaseUrl)};
  var IS_STANDALONE = ${JSON.stringify(isStandalone)};
  var INITIAL_COOKIES = ${JSON.stringify(initialClientCookies)};
  var TARGET_ORIGIN = '';
  try {
    TARGET_ORIGIN = new URL(TARGET_BASE).origin;
  } catch(e) {}
  window.__PROXY_TARGET_BASE__ = TARGET_BASE;
  window.__PROXY_TARGET_ORIGIN__ = TARGET_ORIGIN;

  // Capture real parent before any scripts run & detect whether parent is another proxied page (nested iframe)
  var REAL_PARENT = null;
  var IS_PROXY_PARENT = false;
  try {
    if (window.parent && window.parent !== window) {
      REAL_PARENT = window.parent;
      try {
        if (REAL_PARENT.__PROXY_TARGET_BASE__) {
          IS_PROXY_PARENT = true;
        }
      } catch(e2) {}
    }
  } catch(e) {}

  // Ensure Meta/Instagram /common/referer_frame.php exposes expected pathname before parent onload fires
  try {
    var initUrlObj = new URL(TARGET_BASE);
    if (
      initUrlObj.pathname === '/common/referer_frame.php' ||
      initUrlObj.pathname === '/common/referer_frame.php/' ||
      initUrlObj.pathname === '/intern/common/referer_frame.php'
    ) {
      if (window.history && window.history.replaceState) {
        window.history.replaceState(null, '', initUrlObj.pathname + initUrlObj.search);
      }
    }
  } catch(e) {}

  // Prevent framebusting by making window.top return self, but KEEP REAL_PARENT intact
  try {
    Object.defineProperty(window, 'top', {
      get: function() { return window; },
      set: function() {},
      configurable: true
    });
  } catch(e) {}

  // Prevent sites from detecting "offline / no internet connection"
  try {
    Object.defineProperty(navigator, 'onLine', {
      get: function() { return true; },
      configurable: true
    });
  } catch(e) {}

  // Disable ServiceWorker registration so PWA caches don't trigger "No Connection" / offline fallbacks
  try {
    if ('serviceWorker' in navigator) {
      var rejectSw = function() { return Promise.reject(new Error('ServiceWorker disabled in proxy')); };
      Object.defineProperty(navigator, 'serviceWorker', {
        get: function() {
          return {
            register: rejectSw,
            getRegistration: function() { return Promise.resolve(undefined); },
            getRegistrations: function() { return Promise.resolve([]); },
            addEventListener: function() {},
            removeEventListener: function() {},
            controller: null,
            ready: new Promise(function() {})
          };
        },
        configurable: true
      });
    }
  } catch(e) {}

  // Sandbox document.cookie per target origin so proxied scripts/ads never pollute the proxy domain's real Cookie header
  try {
    var targetOriginKey = '__ytta_vc_';
    try {
      targetOriginKey += new URL(TARGET_BASE).origin;
    } catch(e) {
      targetOriginKey += 'default';
    }
    var virtualCookieStore = {};
    try {
      var savedVc = window.sessionStorage ? window.sessionStorage.getItem(targetOriginKey) : null;
      if (savedVc) {
        var parsedVc = JSON.parse(savedVc);
        if (parsedVc && typeof parsedVc === 'object') virtualCookieStore = parsedVc;
      }
    } catch(e) {}
    if (INITIAL_COOKIES && typeof INITIAL_COOKIES === 'object') {
      for (var ck in INITIAL_COOKIES) {
        if (Object.prototype.hasOwnProperty.call(INITIAL_COOKIES, ck)) {
          virtualCookieStore[ck] = INITIAL_COOKIES[ck];
        }
      }
      try {
        if (window.sessionStorage) {
          window.sessionStorage.setItem(targetOriginKey, JSON.stringify(virtualCookieStore));
        }
      } catch(e) {}
    }

    function mergeProxyCookiesFromHeader(headerVal) {
      if (!headerVal) return;
      try {
        var incoming = JSON.parse(headerVal);
        if (incoming && typeof incoming === 'object') {
          for (var k in incoming) {
            if (Object.prototype.hasOwnProperty.call(incoming, k)) {
              virtualCookieStore[k] = incoming[k];
            }
          }
          if (window.sessionStorage) {
            window.sessionStorage.setItem(targetOriginKey, JSON.stringify(virtualCookieStore));
          }
        }
      } catch(e) {}
    }

    var cookieProto = (typeof Document !== 'undefined' && Document.prototype) ? Document.prototype : document;
    Object.defineProperty(cookieProto, 'cookie', {
      get: function() {
        var out = [];
        for (var k in virtualCookieStore) {
          if (Object.prototype.hasOwnProperty.call(virtualCookieStore, k)) {
            out.push(k + '=' + virtualCookieStore[k]);
          }
        }
        return out.join('; ');
      },
      set: function(val) {
        try {
          var str = (val + '').trim();
          if (!str) return;
          var parts = str.split(';');
          var first = parts[0] || '';
          var eqIdx = first.indexOf('=');
          if (eqIdx <= 0) return;
          var cName = first.slice(0, eqIdx).trim();
          var cVal = first.slice(eqIdx + 1).trim();
          var expired = false;
          for (var i = 1; i < parts.length; i++) {
            var attr = parts[i].trim().toLowerCase();
            if (attr.indexOf('max-age=') === 0) {
              var ma = parseInt(attr.slice(8), 10);
              if (!isNaN(ma) && ma <= 0) expired = true;
            } else if (attr.indexOf('expires=') === 0) {
              var exp = Date.parse(parts[i].trim().slice(8));
              if (!isNaN(exp) && exp <= Date.now()) expired = true;
            }
          }
          if (expired) {
            delete virtualCookieStore[cName];
          } else {
            var keys = Object.keys(virtualCookieStore);
            if (keys.length >= 40 && !Object.prototype.hasOwnProperty.call(virtualCookieStore, cName)) {
              delete virtualCookieStore[keys[0]];
            }
            virtualCookieStore[cName] = cVal;
          }
          if (window.sessionStorage) {
            window.sessionStorage.setItem(targetOriginKey, JSON.stringify(virtualCookieStore));
          }
        } catch(e) {}
      },
      configurable: true
    });
  } catch(e) {}

  function resolveTarget(urlStr) {
    if (!urlStr) return '';
    var trimmed = (urlStr + '').trim();
    // NEVER touch blob:, data:, javascript:, or hash anchors!
    if (
      trimmed.startsWith('blob:') ||
      trimmed.startsWith('data:') ||
      trimmed.startsWith('javascript:') ||
      trimmed.startsWith('about:') ||
      trimmed.startsWith('#') ||
      trimmed.startsWith('mailto:') ||
      trimmed.startsWith('tel:')
    ) {
      return '';
    }
    try {
      // If already proxy URL, extract destination
      if (trimmed.includes('/api/proxy')) {
        var match = trimmed.match(/[?&]url=([^&]+)/);
        if (match && match[1]) {
          return decodeURIComponent(match[1]);
        }
        return TARGET_BASE;
      }

      // If relative to root or same origin
      if (trimmed.startsWith('/') || (window.location && trimmed.includes(window.location.host))) {
        var targetBaseObj = new URL(TARGET_BASE);
        var urlObj = new URL(trimmed, window.location.origin);
        return new URL(urlObj.pathname + urlObj.search + urlObj.hash, targetBaseObj.origin).href;
      }

      return new URL(trimmed, TARGET_BASE).href;
    } catch(e) {
      return trimmed;
    }
  }

  // Bridge postMessage targetOrigin and event.origin between proxied parent & child iframes (e.g. Instagram <-> fbsbx <-> reCAPTCHA)
  try {
    var origWinPostMessage = Window.prototype.postMessage;
    if (origWinPostMessage) {
      Window.prototype.postMessage = function(message, optionsOrTargetOrigin, transfer) {
        var nextArg = optionsOrTargetOrigin;
        try {
          if (this && this !== window && this.__PROXY_TARGET_ORIGIN__) {
            if (typeof optionsOrTargetOrigin === 'string' && optionsOrTargetOrigin !== '*' && optionsOrTargetOrigin !== window.location.origin) {
              nextArg = window.location.origin;
            } else if (optionsOrTargetOrigin && typeof optionsOrTargetOrigin === 'object' && optionsOrTargetOrigin.targetOrigin && optionsOrTargetOrigin.targetOrigin !== '*') {
              nextArg = Object.assign({}, optionsOrTargetOrigin, { targetOrigin: window.location.origin });
            }
          }
        } catch(e) {}
        if (arguments.length >= 3) {
          return origWinPostMessage.call(this, message, nextArg, transfer);
        }
        return origWinPostMessage.call(this, message, nextArg);
      };
    }

    var msgListenerMap = typeof WeakMap !== 'undefined' ? new WeakMap() : null;
    var origAddEventListener = EventTarget.prototype.addEventListener;
    var origRemoveEventListener = EventTarget.prototype.removeEventListener;

    EventTarget.prototype.addEventListener = function(type, listener, options) {
      if (type === 'message' && typeof listener === 'function' && (this === window || (typeof Window !== 'undefined' && this instanceof Window))) {
        var wrapped = msgListenerMap ? msgListenerMap.get(listener) : null;
        if (!wrapped) {
          wrapped = function(ev) {
            try {
              if (ev && ev.source && ev.source !== window && ev.source.__PROXY_TARGET_ORIGIN__) {
                var vOrigin = ev.source.__PROXY_TARGET_ORIGIN__;
                if (vOrigin && ev.origin !== vOrigin) {
                  try {
                    Object.defineProperty(ev, 'origin', {
                      get: function() { return vOrigin; },
                      configurable: true
                    });
                  } catch(defErr) {
                    try {
                      var clonedEv = new MessageEvent('message', {
                        data: ev.data,
                        origin: vOrigin,
                        lastEventId: ev.lastEventId,
                        source: ev.source,
                        ports: ev.ports ? Array.prototype.slice.call(ev.ports) : []
                      });
                      return listener.call(this, clonedEv);
                    } catch(e2) {}
                  }
                }
              }
            } catch(e) {}
            return listener.call(this, ev);
          };
          if (msgListenerMap) msgListenerMap.set(listener, wrapped);
        }
        return origAddEventListener.call(this, type, wrapped, options);
      }
      return origAddEventListener.call(this, type, listener, options);
    };

    EventTarget.prototype.removeEventListener = function(type, listener, options) {
      if (type === 'message' && typeof listener === 'function' && msgListenerMap && msgListenerMap.has(listener)) {
        return origRemoveEventListener.call(this, type, msgListenerMap.get(listener), options);
      }
      return origRemoveEventListener.call(this, type, listener, options);
    };
  } catch(e) {}

  function encodeRecaptchaOrigin(originStr) {
    try {
      var u = new URL(originStr);
      var port = u.port || (u.protocol === 'https:' ? '443' : '80');
      var full = u.protocol + '//' + u.hostname + ':' + port;
      return btoa(full).replace(/\+/g, '-').replace(/\//g, '_').replace(/=/g, '.');
    } catch(e) {
      return '';
    }
  }

  function proxyUrl(targetUrl) {
    if (!targetUrl) return targetUrl;
    var trimmed = (targetUrl + '').trim();
    // Do NOT proxy local blob URLs (used by HTML5 video MSE, HLS, DASH), data URIs, about:blank, or already-proxied URLs
    if (
      trimmed.startsWith('blob:') ||
      trimmed.startsWith('data:') ||
      trimmed.startsWith('javascript:') ||
      trimmed.startsWith('about:') ||
      trimmed.startsWith('#') ||
      trimmed.startsWith('/api/proxy?')
    ) {
      return targetUrl;
    }
    var resolved = resolveTarget(targetUrl);
    if (!resolved) return targetUrl;

    try {
      var resolvedObj = new URL(resolved);
      // Fix Google reCAPTCHA anchor/bframe co= domain parameter to reflect the real target origin (e.g. fbsbx.com) instead of proxy host
      if (
        (resolvedObj.hostname.includes('google.') || resolvedObj.hostname.includes('recaptcha.net')) &&
        /\/recaptcha\/(api2|enterprise)\/(anchor|bframe)/i.test(resolvedObj.pathname) &&
        resolvedObj.searchParams.has('co') &&
        TARGET_ORIGIN
      ) {
        var encodedOrigin = encodeRecaptchaOrigin(TARGET_ORIGIN);
        if (encodedOrigin) {
          resolvedObj.searchParams.set('co', encodedOrigin);
          resolved = resolvedObj.href;
        }
      }
      // Fix Meta/fbsbx captcha referer param if it captured proxy host origin
      if (
        resolvedObj.hostname.endsWith('fbsbx.com') &&
        resolvedObj.searchParams.has('referer') &&
        TARGET_ORIGIN
      ) {
        var refParam = resolvedObj.searchParams.get('referer') || '';
        if (refParam.includes(window.location.host) || !refParam) {
          resolvedObj.searchParams.set('referer', TARGET_ORIGIN);
          resolved = resolvedObj.href;
        }
      }
    } catch(e) {}

    return '/api/proxy?url=' + encodeURIComponent(resolved) + (IS_STANDALONE ? '&standalone=1' : '');
  }

  function rewriteAndNotify(targetUrl) {
    if (!targetUrl) return;
    var trimmed = (targetUrl + '').trim();
    if (trimmed.startsWith('blob:') || trimmed.startsWith('data:') || trimmed.startsWith('#')) return;

    var resolved = resolveTarget(targetUrl);
    if (!resolved) return;
    try {
      if (REAL_PARENT && !IS_PROXY_PARENT && !IS_STANDALONE) {
        REAL_PARENT.postMessage({ type: 'PROXY_NAVIGATE', url: resolved }, '*');
      } else {
        window.location.href = proxyUrl(resolved);
      }
    } catch(e) {
      window.location.href = proxyUrl(resolved);
    }
  }

  // Intercept window.open so clicks on links or scripts NEVER redirect to an unproxied new tab
  try {
    var originalWindowOpen = window.open;
    window.open = function(url, target, features) {
      if (!url) return window;
      var trimmed = (url + '').trim();
      if (trimmed.startsWith('blob:') || trimmed.startsWith('data:') || trimmed.startsWith('javascript:')) {
        return originalWindowOpen.call(window, url, target, features);
      }
      var resolved = resolveTarget(url);
      if (!resolved) return window;

      if (REAL_PARENT && !IS_PROXY_PARENT && !IS_STANDALONE) {
        REAL_PARENT.postMessage({ type: 'PROXY_NAVIGATE', url: resolved }, '*');
        return window;
      } else {
        window.location.href = proxyUrl(resolved);
        return window;
      }
    };
  } catch(e) {}

  // Hook fetch
  if (window.fetch) {
    var originalFetch = window.fetch;
    window.fetch = function(resource, init) {
      var callPromise;
      try {
        if (typeof resource === 'string') {
          var trimmed = resource.trim();
          if (trimmed.startsWith('blob:') || trimmed.startsWith('data:')) {
            return originalFetch.call(this, resource, init);
          }
          var proxied = proxyUrl(resource);
          callPromise = originalFetch.call(this, proxied, init);
        } else if (typeof URL !== 'undefined' && resource instanceof URL) {
          var hrefStr = resource.href;
          if (hrefStr.startsWith('blob:') || hrefStr.startsWith('data:')) {
            return originalFetch.call(this, resource, init);
          }
          callPromise = originalFetch.call(this, proxyUrl(hrefStr), init);
        } else if (resource && resource.url) {
          var resUrl = (resource.url + '').trim();
          if (resUrl.startsWith('blob:') || resUrl.startsWith('data:')) {
            return originalFetch.call(this, resource, init);
          }
          var reqInit = init ? Object.assign({}, init) : {};
          if (!reqInit.method && resource.method) reqInit.method = resource.method;
          if (!reqInit.headers && resource.headers) reqInit.headers = resource.headers;
          if (!reqInit.credentials && resource.credentials) reqInit.credentials = resource.credentials;
          if (reqInit.integrity) delete reqInit.integrity;
          if (!reqInit.body && resource.method && resource.method !== 'GET' && resource.method !== 'HEAD' && resource.body && typeof resource.clone === 'function') {
            callPromise = resource.clone().arrayBuffer().then(function(buf) {
              reqInit.body = buf;
              return originalFetch.call(window, proxyUrl(resUrl), reqInit);
            });
          } else {
            callPromise = originalFetch.call(this, proxyUrl(resUrl), reqInit);
          }
        } else {
          callPromise = originalFetch.call(this, resource, init);
        }
      } catch(e) {
        return originalFetch.call(this, resource, init);
      }
      if (callPromise && typeof callPromise.then === 'function') {
        return callPromise.then(function(resp) {
          try {
            var vcHdr = resp && resp.headers ? resp.headers.get('X-Proxy-VC') : null;
            if (vcHdr && typeof mergeProxyCookiesFromHeader === 'function') {
              mergeProxyCookiesFromHeader(vcHdr);
            }
          } catch(e) {}
          return resp;
        });
      }
      return callPromise;
    };
  }

  // Hook navigator.sendBeacon so telemetry/session beacons route through proxy
  try {
    if (navigator && typeof navigator.sendBeacon === 'function') {
      var origSendBeacon = navigator.sendBeacon.bind(navigator);
      navigator.sendBeacon = function(url, data) {
        try {
          if (typeof url === 'string' && !url.startsWith('blob:') && !url.startsWith('data:')) {
            return origSendBeacon(proxyUrl(url), data);
          }
        } catch(e) {}
        return origSendBeacon(url, data);
      };
    }
  } catch(e) {}

  // Hook XMLHttpRequest
  if (window.XMLHttpRequest) {
    var originalOpen = XMLHttpRequest.prototype.open;
    var originalSend = XMLHttpRequest.prototype.send;
    XMLHttpRequest.prototype.open = function(method, url, async, user, password) {
      try {
        var strUrl = (url + '').trim();
        if (!strUrl.startsWith('blob:') && !strUrl.startsWith('data:')) {
          var proxied = proxyUrl(strUrl);
          if (arguments.length <= 2) {
            return originalOpen.call(this, method, proxied);
          }
          return originalOpen.call(this, method, proxied, async, user, password);
        }
      } catch(e) {}
      if (arguments.length <= 2) {
        return originalOpen.call(this, method, url);
      }
      return originalOpen.call(this, method, url, async, user, password);
    };
    XMLHttpRequest.prototype.send = function(body) {
      try {
        this.addEventListener('readystatechange', function() {
          if (this.readyState >= 2) {
            try {
              var vcHdr = this.getResponseHeader('X-Proxy-VC');
              if (vcHdr && typeof mergeProxyCookiesFromHeader === 'function') {
                mergeProxyCookiesFromHeader(vcHdr);
              }
            } catch(e) {}
          }
        });
      } catch(e) {}
      return originalSend.call(this, body);
    };
  }

  // Hook HTMLImageElement.prototype.src and HTMLImageElement.prototype.srcset
  // Ensures dynamic image loads by React/Next.js/Vue go through proxy
  try {
    var imgProto = HTMLImageElement.prototype;
    var imgSrcDesc = Object.getOwnPropertyDescriptor(imgProto, 'src');
    if (imgSrcDesc && imgSrcDesc.set) {
      var origSrcSet = imgSrcDesc.set;
      var origSrcGet = imgSrcDesc.get;
      Object.defineProperty(imgProto, 'src', {
        get: function() {
          return origSrcGet ? origSrcGet.call(this) : this.getAttribute('src');
        },
        set: function(val) {
          if (val && typeof val === 'string') {
            var trimmed = val.trim();
            if (!trimmed.startsWith('blob:') && !trimmed.startsWith('data:') && !trimmed.startsWith('javascript:')) {
              val = proxyUrl(trimmed);
            }
          }
          return origSrcSet.call(this, val);
        },
        configurable: true,
        enumerable: true
      });
    }

    var imgSrcsetDesc = Object.getOwnPropertyDescriptor(imgProto, 'srcset');
    if (imgSrcsetDesc && imgSrcsetDesc.set) {
      var origSrcsetSet = imgSrcsetDesc.set;
      var origSrcsetGet = imgSrcsetDesc.get;
      Object.defineProperty(imgProto, 'srcset', {
        get: function() {
          return origSrcsetGet ? origSrcsetGet.call(this) : this.getAttribute('srcset');
        },
        set: function(val) {
          if (val && typeof val === 'string') {
            val = val.split(',').map(function(part) {
              var p = part.trim();
              var segs = p.split(/\s+/);
              if (segs[0] && !segs[0].startsWith('blob:') && !segs[0].startsWith('data:')) {
                segs[0] = proxyUrl(segs[0]);
              }
              return segs.join(' ');
            }).join(', ');
          }
          return origSrcsetSet.call(this, val);
        },
        configurable: true,
        enumerable: true
      });
    }
  } catch(e) {}

  // Hook Element.prototype.setAttribute and dynamic .src setters for script/iframe/media
  try {
    function hookSrcProperty(proto) {
      if (!proto) return;
      var desc = Object.getOwnPropertyDescriptor(proto, 'src');
      if (desc && desc.set && desc.configurable) {
        var origSet = desc.set;
        var origGet = desc.get;
        Object.defineProperty(proto, 'src', {
          get: function() {
            return origGet ? origGet.call(this) : this.getAttribute('src');
          },
          set: function(val) {
            if ((val === null || val === undefined || val === '') && typeof HTMLMediaElement !== 'undefined' && this instanceof HTMLMediaElement) {
              this.removeAttribute('src');
              return;
            }
            if (val && typeof val === 'string') {
              var trimmed = val.trim();
              if (
                trimmed &&
                !trimmed.startsWith('blob:') &&
                !trimmed.startsWith('data:') &&
                !trimmed.startsWith('javascript:') &&
                !trimmed.startsWith('about:') &&
                !trimmed.startsWith('/api/proxy?')
              ) {
                val = proxyUrl(trimmed);
              }
            }
            return origSet.call(this, val);
          },
          configurable: true,
          enumerable: true
        });
      }
    }
    hookSrcProperty(typeof HTMLScriptElement !== 'undefined' ? HTMLScriptElement.prototype : null);
    hookSrcProperty(typeof HTMLIFrameElement !== 'undefined' ? HTMLIFrameElement.prototype : null);
    hookSrcProperty(typeof HTMLMediaElement !== 'undefined' ? HTMLMediaElement.prototype : null);
    hookSrcProperty(typeof HTMLSourceElement !== 'undefined' ? HTMLSourceElement.prototype : null);

    // Also hook HTMLLinkElement.prototype.href so dynamic stylesheet loaders go through proxy
    try {
      var linkProto = typeof HTMLLinkElement !== 'undefined' ? HTMLLinkElement.prototype : null;
      var linkHrefDesc = linkProto ? Object.getOwnPropertyDescriptor(linkProto, 'href') : null;
      if (linkProto && linkHrefDesc && linkHrefDesc.set && linkHrefDesc.configurable) {
        var origLinkSet = linkHrefDesc.set;
        var origLinkGet = linkHrefDesc.get;
        Object.defineProperty(linkProto, 'href', {
          get: function() {
            return origLinkGet ? origLinkGet.call(this) : this.getAttribute('href');
          },
          set: function(val) {
            var rel = (this.getAttribute('rel') || '').toLowerCase();
            if (rel !== 'preconnect' && rel !== 'dns-prefetch' && rel !== 'canonical' && val && typeof val === 'string') {
              var trimmed = val.trim();
              if (trimmed && !trimmed.startsWith('blob:') && !trimmed.startsWith('data:') && !trimmed.startsWith('/api/proxy?')) {
                val = proxyUrl(trimmed);
              }
            }
            return origLinkSet.call(this, val);
          },
          configurable: true,
          enumerable: true
        });
      }
    } catch(e) {}

    var origSetAttribute = Element.prototype.setAttribute;
    Element.prototype.setAttribute = function(name, value) {
      if (name && typeof value === 'string') {
        var lower = name.toLowerCase();
        if (lower === 'src' || lower === 'data-src' || lower === 'data-original') {
          var trimmed = value.trim();
          if (
            trimmed &&
            !trimmed.startsWith('blob:') &&
            !trimmed.startsWith('data:') &&
            !trimmed.startsWith('javascript:') &&
            !trimmed.startsWith('about:') &&
            !trimmed.startsWith('/api/proxy?')
          ) {
            value = proxyUrl(trimmed);
          }
        } else if (lower === 'href' && this.tagName === 'LINK') {
          var linkRel = (this.getAttribute('rel') || '').toLowerCase();
          if (linkRel !== 'preconnect' && linkRel !== 'dns-prefetch' && linkRel !== 'canonical') {
            var hTrimmed = value.trim();
            if (hTrimmed && !hTrimmed.startsWith('blob:') && !hTrimmed.startsWith('data:') && !hTrimmed.startsWith('/api/proxy?')) {
              value = proxyUrl(hTrimmed);
            }
          }
        } else if (lower === 'sandbox' && value.includes('allow-scripts') && value.includes('allow-same-origin') && !value.includes('allow-forms')) {
          value = value + ' allow-forms';
        } else if (lower === 'srcset' || lower === 'data-srcset') {
          value = value.split(',').map(function(part) {
            var p = part.trim();
            var segs = p.split(/\s+/);
            if (segs[0] && !segs[0].startsWith('blob:') && !segs[0].startsWith('data:')) {
              segs[0] = proxyUrl(segs[0]);
            }
            return segs.join(' ');
          }).join(', ');
        }
      }
      return origSetAttribute.call(this, name, value);
    };
  } catch(e) {}

  // Hook history.pushState and history.replaceState for SPAs without triggering full iframe reloads
  try {
    var originalPushState = history.pushState;
    var originalReplaceState = history.replaceState;

    history.pushState = function(state, unused, url) {
      var nextArgUrl = url;
      if (url) {
        var resolved = resolveTarget(url);
        if (resolved) {
          nextArgUrl = proxyUrl(resolved);
          if (REAL_PARENT && !IS_PROXY_PARENT && !IS_STANDALONE) {
            REAL_PARENT.postMessage({ type: 'PROXY_URL_SYNC', url: resolved }, '*');
          }
        }
      }
      return originalPushState.call(this, state, unused, nextArgUrl);
    };

    history.replaceState = function(state, unused, url) {
      var nextArgUrl = url;
      if (url) {
        var resolved = resolveTarget(url);
        if (resolved) {
          nextArgUrl = proxyUrl(resolved);
          if (REAL_PARENT && !IS_PROXY_PARENT && !IS_STANDALONE) {
            REAL_PARENT.postMessage({ type: 'PROXY_URL_SYNC', url: resolved }, '*');
          }
        }
      }
      return originalReplaceState.call(this, state, unused, nextArgUrl);
    };
  } catch(e) {}

  // Hook location.assign and location.replace
  try {
    var originalAssign = window.location.assign;
    if (originalAssign) {
      window.location.assign = function(url) {
        var resolved = resolveTarget(url);
        if (resolved) {
          rewriteAndNotify(resolved);
        } else {
          originalAssign.call(window.location, url);
        }
      };
    }
  } catch(e) {}

  try {
    var originalReplace = window.location.replace;
    if (originalReplace) {
      window.location.replace = function(url) {
        var resolved = resolveTarget(url);
        if (resolved) {
          rewriteAndNotify(resolved);
        } else {
          originalReplace.call(window.location, url);
        }
      };
    }
  } catch(e) {}

  // Hook link clicks to prevent opening in a new tab or leaving proxy
  document.addEventListener('click', function(e) {
    var anchor = e.target && e.target.closest ? e.target.closest('a') : null;
    if (anchor) {
      var rawHref = anchor.getAttribute('href') || anchor.href;
      if (
        rawHref &&
        !rawHref.startsWith('#') &&
        !rawHref.startsWith('javascript:') &&
        !rawHref.startsWith('mailto:') &&
        !rawHref.startsWith('tel:') &&
        !rawHref.startsWith('blob:')
      ) {
        e.preventDefault();
        e.stopPropagation();
        rewriteAndNotify(rawHref);
      }
    }
  }, true);

  // Hook form submissions (search boxes, DuckDuckGo, Google, Bing, etc.)
  function handleFormSubmitAction(form) {
    if (!form) return false;
    try {
      var rawAction = form.getAttribute('data-target-action') || form.getAttribute('action') || '';
      var formId = (form.id || '').toLowerCase();
      if (formId === 'challenge-form' || formId === 'img-form' || rawAction.includes('anomaly.js')) {
        return false;
      }
      var method = (form.method || 'GET').toUpperCase();
      var resolvedBase = resolveTarget(rawAction) || TARGET_BASE;

      // Extract search query if present
      var qInput = form.querySelector('input[name="q"], input[name="p"], input[name="query"], input[name="search_query"], input[type="search"]');
      var qVal = qInput ? (qInput.value || '').trim() : '';

      var isDdg = TARGET_BASE.includes('duckduckgo.com') || resolvedBase.includes('duckduckgo.com') || rawAction.includes('duckduckgo.com');
      var isGoogle = TARGET_BASE.includes('google.') || resolvedBase.includes('google.') || rawAction.includes('google.');
      var isBing = TARGET_BASE.includes('bing.') || resolvedBase.includes('bing.') || rawAction.includes('bing.');

      if (isDdg && qVal) {
        rewriteAndNotify('https://html.duckduckgo.com/html/?q=' + encodeURIComponent(qVal));
        return true;
      }

      if (isGoogle && qVal) {
        rewriteAndNotify('https://www.google.com/search?q=' + encodeURIComponent(qVal));
        return true;
      }

      if (isBing && qVal) {
        rewriteAndNotify('https://www.bing.com/search?q=' + encodeURIComponent(qVal));
        return true;
      }

      // If GET form or any search input is present, build query URL and navigate
      if (method === 'GET' || qVal) {
        var urlObj;
        try {
          urlObj = new URL(resolvedBase);
        } catch(e) {
          urlObj = new URL(TARGET_BASE);
        }

        var elements = form.elements;
        if (elements && elements.length > 0) {
          for (var i = 0; i < elements.length; i++) {
            var el = elements[i];
            if (!el.name || el.disabled || el.name === 'url') continue;
            if ((el.type === 'radio' || el.type === 'checkbox') && !el.checked) continue;
            if (el.type === 'submit' && !el.value) continue;
            urlObj.searchParams.set(el.name, el.value);
          }
        }
        rewriteAndNotify(urlObj.href);
        return true;
      } else {
        // For standard POST on other sites, ensure action points to proxy with target URL
        if (!form.action || !form.action.includes('/api/proxy')) {
          form.action = proxyUrl(resolvedBase);
        }
        var hiddenUrl = form.querySelector('input[name="url"]');
        if (!hiddenUrl) {
          hiddenUrl = document.createElement('input');
          hiddenUrl.type = 'hidden';
          hiddenUrl.name = 'url';
          form.appendChild(hiddenUrl);
        }
        hiddenUrl.value = resolvedBase;
        return false;
      }
    } catch(err) {
      return false;
    }
  }

  // Intercept form.submit() calls from scripts (e.g. Enter key handlers)
  try {
    var originalFormSubmit = HTMLFormElement.prototype.submit;
    HTMLFormElement.prototype.submit = function() {
      var handled = handleFormSubmitAction(this);
      if (!handled) {
        originalFormSubmit.call(this);
      }
    };
  } catch(e) {}

  // Intercept standard submit events
  document.addEventListener('submit', function(e) {
    var handled = handleFormSubmitAction(e.target);
    if (handled) {
      e.preventDefault();
      e.stopPropagation();
    }
  }, true);

  // Intercept button clicks ONLY for dedicated search buttons (DuckDuckGo, Bing, etc.)
  document.addEventListener('click', function(e) {
    var btn = e.target && e.target.closest ? e.target.closest('.search__button, #search_button_homepage, input[name="b"]') : null;
    if (btn && btn.form) {
      var handled = handleFormSubmitAction(btn.form);
      if (handled) {
        e.preventDefault();
        e.stopPropagation();
      }
    }
  }, true);

  // Auto-launch HTML5 games (like itch.io "Run game" button) directly inside the proxy iframe
  document.addEventListener('click', function(e) {
    var loadBtn = e.target && e.target.closest ? e.target.closest('.load_iframe_btn, #load_iframe_btn, [class*="load_iframe"]') : null;
    if (loadBtn) {
      var placeholder = loadBtn.closest ? loadBtn.closest('.iframe_placeholder, [data-iframe]') : null;
      if (!placeholder) {
        placeholder = document.querySelector('.iframe_placeholder, [data-iframe]');
      }
      if (placeholder) {
        var rawIframeHtml = placeholder.getAttribute('data-iframe');
        if (rawIframeHtml) {
          e.preventDefault();
          e.stopPropagation();
          var rewrittenHtml = rawIframeHtml.replace(/src=["']([^"']+)["']/gi, function(match, src) {
            return 'src="' + proxyUrl(src) + '"';
          });
          var temp = document.createElement('div');
          temp.innerHTML = rewrittenHtml;
          var newIframe = temp.firstElementChild;
          if (newIframe) {
            newIframe.setAttribute('allow', 'autoplay; fullscreen *; geolocation; microphone; camera; midi; monetization; xr-spatial-tracking; gamepad; gyroscope; accelerometer; xr; cross-origin-isolated; web-share');
            newIframe.setAttribute('allowfullscreen', 'true');
            placeholder.parentNode.replaceChild(newIframe, placeholder);
            var gameFrame = newIframe.closest ? newIframe.closest('.game_frame') : null;
            if (gameFrame) {
              gameFrame.classList.add('game_loaded');
              gameFrame.classList.remove('game_pending');
            }
          }
        }
      }
    }
  }, true);

  // Intercept Enter key inside search input fields
  document.addEventListener('keydown', function(e) {
    if (e.key === 'Enter' && e.target && (e.target.tagName === 'INPUT' || e.target.tagName === 'TEXTAREA')) {
      if (e.target.form) {
        var handled = handleFormSubmitAction(e.target.form);
        if (handled) {
          e.preventDefault();
          e.stopPropagation();
        }
      }
    }
  }, true);

  // Ensure manga/comic images are displayed and spinners hidden
  function fixMangaReaderSpinners() {
    var imgs = document.querySelectorAll('img[class*="hidden"], img[data-nimg]');
    for (var i = 0; i < imgs.length; i++) {
      var img = imgs[i];
      if (img.classList.contains('hidden') && (img.getAttribute('data-nimg') || img.src)) {
        img.classList.remove('hidden');
        img.style.display = 'block';
      }
      var parent = img.parentElement;
      if (parent) {
        var spin = parent.querySelector('svg.animate-spin, .animate-spin');
        if (spin) {
          spin.style.display = 'none';
        }
      }
      // If image is already loaded, fire load event to notify Next.js / React framework
      if (img.complete && img.naturalWidth > 0 && !img.dataset.loadNotified) {
        img.dataset.loadNotified = 'true';
        try {
          img.dispatchEvent(new Event('load'));
        } catch(e) {}
      }
    }
  }

  if (document.readyState === 'loading') {
    document.addEventListener('DOMContentLoaded', fixMangaReaderSpinners);
  } else {
    fixMangaReaderSpinners();
  }
  window.addEventListener('load', fixMangaReaderSpinners);
  setInterval(fixMangaReaderSpinners, 600);

  // Inform parent frame about title and status (only top proxy frame -> host app)
  function notifyReady() {
    try {
      if (REAL_PARENT && !IS_PROXY_PARENT) {
        REAL_PARENT.postMessage({
          type: 'PROXY_PAGE_READY',
          title: document.title || 'Halaman Web',
          url: TARGET_BASE
        }, '*');
      }
    } catch(e) {}
  }

  window.addEventListener('load', notifyReady);
  setTimeout(notifyReady, 500);
  setTimeout(notifyReady, 1500);
})();
</script>
`;
}

// API endpoint to inspect website metadata, headers, status, and latency
app.get('/api/inspect', async (req, res) => {
  const target = req.query.url as string;
  if (!target) {
    return res.status(400).json({ error: 'Parameter url diperlukan' });
  }

  const check = await validateTargetUrl(target, req.headers.host);
  if (!check.valid || !check.url) {
    return res.status(400).json({ error: check.error });
  }

  const startTime = Date.now();
  try {
    const controller = new AbortController();
    const timeoutId = setTimeout(() => controller.abort(), 10000);

    const response = await fetch(check.url.toString(), {
      method: 'GET',
      headers: {
        'User-Agent': 'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/124.0.0.0 Safari/537.36',
        'Accept': 'text/html,application/xhtml+xml,application/xml;q=0.9,image/avif,image/webp,*/*;q=0.8',
        'Accept-Language': 'id-ID,id;q=0.9,en-US;q=0.8,en;q=0.7',
      },
      signal: controller.signal,
      redirect: 'follow',
    });

    clearTimeout(timeoutId);
    const latency = Date.now() - startTime;
    const finalUrl = response.url;
    const contentType = response.headers.get('content-type') || 'unknown';
    const status = response.status;
    const statusText = response.statusText;

    // Collect headers
    const headers: Record<string, string> = {};
    response.headers.forEach((val, key) => {
      headers[key] = val;
    });

    let title = '';
    let description = '';
    let previewSnippet = '';

    if (contentType.includes('text/html')) {
      const text = await response.text();
      const $ = cheerio.load(text);
      title = $('title').first().text().trim();
      description = $('meta[name="description"]').attr('content') || $('meta[property="og:description"]').attr('content') || '';
      const bodyText = $('body').text().replace(/\s+/g, ' ').trim();
      previewSnippet = bodyText.slice(0, 300);
    }

    return res.json({
      success: true,
      originalUrl: check.url.toString(),
      finalUrl,
      status,
      statusText,
      latencyMs: latency,
      contentType,
      title: title || finalUrl,
      description,
      previewSnippet,
      server: headers['server'] || 'Unknown',
      securityHeaders: {
        hsts: !!headers['strict-transport-security'],
        xContentTypeOptions: headers['x-content-type-options'] || 'None',
        xFrameOptions: headers['x-frame-options'] || 'None',
        contentSecurityPolicy: !!headers['content-security-policy'],
      },
      allHeaders: headers,
    });
  } catch (err: any) {
    const latency = Date.now() - startTime;
    return res.status(502).json({
      error: 'Gagal terhubung ke web tujuan: ' + (err?.message || 'Timeout / Connection Refused'),
      latencyMs: latency,
    });
  }
});

// Helper to rewrite URLs to go through proxy
function toProxiedUrl(rawUrl: string, baseUrl: string, isStandalone: boolean): string {
  if (!rawUrl) return '';
  const trimmed = rawUrl.trim();
  if (
    trimmed.startsWith('data:') ||
    trimmed.startsWith('blob:') ||
    trimmed.startsWith('javascript:') ||
    trimmed.startsWith('#') ||
    trimmed.startsWith('mailto:') ||
    trimmed.startsWith('tel:')
  ) {
    return rawUrl;
  }
  try {
    const absUrlObj = new URL(trimmed, baseUrl);
    if (
      (absUrlObj.hostname === 'www.bing.com' || absUrlObj.hostname === 'bing.com') &&
      absUrlObj.pathname === '/ck/a'
    ) {
      const uParam = absUrlObj.searchParams.get('u');
      if (uParam && uParam.startsWith('a1')) {
        try {
          const decoded = Buffer.from(uParam.slice(2), 'base64url').toString('utf8');
          if (decoded.startsWith('http://') || decoded.startsWith('https://')) {
            return `/api/proxy?url=${encodeURIComponent(decoded)}${isStandalone ? '&standalone=1' : ''}`;
          }
        } catch {}
      }
    }
    return `/api/proxy?url=${encodeURIComponent(absUrlObj.href)}${isStandalone ? '&standalone=1' : ''}`;
  } catch {
    return rawUrl;
  }
}

// Rewrite url(...) and @import inside CSS stylesheets
function rewriteCssUrls(css: string, baseUrl: string, isStandalone: boolean): string {
  if (!css) return '';
  // 1. Rewrite url(...)
  let rewritten = css.replace(/url\(\s*(['"]?)(.*?)\1\s*\)/gi, (match, quote, innerUrl) => {
    const trimmed = (innerUrl || '').trim();
    if (!trimmed || trimmed.startsWith('data:') || trimmed.startsWith('blob:') || trimmed.startsWith('#')) {
      return match;
    }
    const proxied = toProxiedUrl(trimmed, baseUrl, isStandalone);
    return `url("${proxied}")`;
  });

  // 2. Rewrite @import
  rewritten = rewritten.replace(/@import\s+(['"])(.*?)\1/gi, (match, quote, innerUrl) => {
    const trimmed = (innerUrl || '').trim();
    if (!trimmed || trimmed.startsWith('data:') || trimmed.startsWith('blob:')) {
      return match;
    }
    const proxied = toProxiedUrl(trimmed, baseUrl, isStandalone);
    return `@import "${proxied}"`;
  });

  return rewritten;
}

// Rewrite srcset attributes for responsive images
function rewriteSrcset(srcset: string, baseUrl: string, isStandalone: boolean): string {
  if (!srcset) return '';
  return srcset
    .split(',')
    .map((part) => {
      const segs = part.trim().split(/\s+/);
      if (segs[0]) {
        segs[0] = toProxiedUrl(segs[0], baseUrl, isStandalone);
      }
      return segs.join(' ');
    })
    .join(', ');
}

// Standalone mode floating bar injected into pages when viewed directly in a new tab
function getStandaloneToolbarHtml(currentUrl: string): string {
  return `
<div id="__ytta_proxy_bar__" style="position:fixed;top:0;left:0;right:0;height:40px;background:#0f172a;color:#f8fafc;display:flex;align-items:center;justify-content:space-between;padding:0 12px;z-index:2147483647;font-family:-apple-system,BlinkMacSystemFont,Segoe UI,Roboto,sans-serif;font-size:12px;border-bottom:1px solid #334155;box-shadow:0 4px 12px rgba(0,0,0,0.4);">
  <div style="display:flex;align-items:center;gap:8px;overflow:hidden;">
    <a href="/" style="display:inline-flex;align-items:center;gap:6px;background:#10b981;color:#ffffff;padding:4px 10px;border-radius:6px;text-decoration:none;font-weight:600;font-size:11px;">
      &larr; Kembali ke YTTA
    </a>
    <span style="display:inline-flex;align-items:center;gap:4px;color:#34d399;font-weight:500;">
      &#x1F6E1;&#xFE0F; Proxy VPN Aktif
    </span>
    <span style="color:#64748b;">|</span>
    <span style="color:#94a3b8;white-space:nowrap;overflow:hidden;text-overflow:ellipsis;max-width:400px;">
      ${currentUrl}
    </span>
  </div>
  <div style="display:flex;align-items:center;gap:8px;">
    <button onclick="window.location.reload()" style="background:#1e293b;border:1px solid #475569;color:#e2e8f0;padding:4px 8px;border-radius:5px;cursor:pointer;font-size:11px;">
      Refresh
    </button>
    <button onclick="document.getElementById('__ytta_proxy_bar__').style.display='none'" style="background:transparent;border:none;color:#94a3b8;cursor:pointer;font-size:14px;padding:2px 6px;" title="Sembunyikan Bar">
      &times;
    </button>
  </div>
</div>
<div style="height:40px;width:100%;" id="__ytta_proxy_bar_spacer__"></div>
`;
}

// Core proxy execution handler for any URL
async function executeProxyFetch(
  targetUrl: string,
  req: express.Request,
  res: express.Response,
  mode: string,
  isStandalone: boolean
) {
  const check = await validateTargetUrl(targetUrl, req.headers.host);
  if (!check.valid || !check.url) {
    const rawSearchQuery = targetUrl.replace(/^https?:\/\//i, '').replace(/\/.*$/, '').trim();
    const fallbackSearchUrl = `/api/proxy?url=${encodeURIComponent('https://duckduckgo.com/?ia=web&q=' + encodeURIComponent(rawSearchQuery))}`;
    return res.status(400).send(`
      <!DOCTYPE html>
      <html>
        <head><title>Proxy Security Alert</title><meta charset="utf-8"></head>
        <body style="font-family: -apple-system, BlinkMacSystemFont, sans-serif; padding: 40px; text-align: center; background: #0f172a; color: #f8fafc;">
          <div style="max-width: 500px; margin: 0 auto; background: #1e293b; padding: 28px; border-radius: 12px; border: 1px solid #334155;">
            <h2 style="color: #f87171; margin-top: 0;">Alamat Web Tidak Ditemukan</h2>
            <p style="color: #94a3b8; font-size: 14px; line-height: 1.6;">${check.error || 'URL tidak diizinkan atau nama domain tidak dapat dijangkau.'}</p>
            <div style="margin-top: 24px; display: flex; flex-direction: column; gap: 10px;">
              <a href="${fallbackSearchUrl}" style="display:inline-block; padding: 10px 16px; background: #10b981; color: white; border-radius: 8px; text-decoration: none; font-weight: 600; font-size: 13px;">
                Cari &ldquo;${rawSearchQuery}&rdquo; di Web &rarr;
              </a>
              <a href="/" style="display:inline-block; padding: 8px 14px; background: #334155; color: #cbd5e1; border-radius: 8px; text-decoration: none; font-size: 12px;">
                Kembali ke Beranda
              </a>
            </div>
          </div>
        </body>
      </html>
    `);
  }

  // Merge any extra GET query params from req.query (e.g. form fields submitted by GET forms)
  if (req.method === 'GET' && req.query) {
    for (const [key, val] of Object.entries(req.query)) {
      if (key !== 'url' && key !== 'mode' && key !== 'standalone' && typeof val === 'string') {
        check.url.searchParams.set(key, val);
      }
    }
  }

  try {
    const controller = new AbortController();
    const timeoutId = setTimeout(() => controller.abort(), 30000);

    // Determine originating Referer for hotlink protection and image CDNs
    let originatingReferer = check.url.origin + '/';
    const clientReferer = req.headers['referer'] as string | undefined;
    if (clientReferer && clientReferer.includes('/api/proxy')) {
      try {
        const refObj = new URL(clientReferer, `http://${req.headers.host || 'localhost'}`);
        const refTarget = refObj.searchParams.get('url');
        if (refTarget) {
          originatingReferer = refTarget;
        }
      } catch {}
    } else if (req.headers.cookie && req.headers.cookie.includes('__proxy_last_origin=')) {
      try {
        const m = req.headers.cookie.match(/__proxy_last_origin=([^;]+)/);
        if (m && m[1]) {
          originatingReferer = decodeURIComponent(m[1]) + '/';
        }
      } catch {}
    }

    const isAjaxReq =
      req.headers['x-requested-with'] === 'XMLHttpRequest' ||
      req.headers['sec-fetch-mode'] === 'cors' ||
      req.headers['sec-fetch-dest'] === 'empty';

    let secFetchSite = 'cross-site';
    try {
      const refUrlObj = new URL(originatingReferer);
      if (refUrlObj.origin === check.url.origin) {
        secFetchSite = 'same-origin';
      } else {
        const refParts = refUrlObj.hostname.toLowerCase().split('.');
        const tgtParts = check.url.hostname.toLowerCase().split('.');
        const refRoot = refParts.slice(-2).join('.');
        const tgtRoot = tgtParts.slice(-2).join('.');
        if (refRoot && refRoot === tgtRoot && refUrlObj.protocol === check.url.protocol) {
          secFetchSite = 'same-site';
        }
      }
    } catch {}

    const fetchHeaders: Record<string, string> = {
      'User-Agent':
        'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/126.0.0.0 Safari/537.36',
      'Accept':
        (req.headers['accept'] as string) ||
        'text/html,application/xhtml+xml,application/xml;q=0.9,image/avif,image/webp,image/apng,video/*,audio/*,*/*;q=0.8',
      'Accept-Language': (req.headers['accept-language'] as string) || 'id-ID,id;q=0.9,en-US;q=0.8,en;q=0.7',
      'Sec-Ch-Ua': '"Chromium";v="126", "Google Chrome";v="126", "Not-A.Brand";v="99"',
      'Sec-Ch-Ua-Mobile': '?0',
      'Sec-Ch-Ua-Platform': '"Windows"',
      'Referer': originatingReferer,
      'Sec-Fetch-Site': secFetchSite,
    };

    // fbsbx.com captcha iframes require a facebook.com referer or return 404 Not Found
    if (
      (check.url.hostname === 'fbsbx.com' || check.url.hostname.endsWith('.fbsbx.com')) &&
      !originatingReferer.includes('facebook.com') &&
      !originatingReferer.includes('fbsbx.com')
    ) {
      fetchHeaders['Referer'] = 'https://www.facebook.com/common/referer_frame.php?cb=1';
      fetchHeaders['Sec-Fetch-Site'] = 'cross-site';
    }

    // Rewrite Google reCAPTCHA anchor/bframe co= param on server if it still contains proxy host origin
    if (
      (check.url.hostname.includes('google.') || check.url.hostname.includes('recaptcha.net')) &&
      /\/recaptcha\/(api2|enterprise)\/(anchor|bframe)/i.test(check.url.pathname) &&
      check.url.searchParams.has('co')
    ) {
      try {
        const refOrigin = new URL(originatingReferer);
        const proxyHostOnly = (req.headers.host || '').split(':')[0].toLowerCase();
        if (refOrigin.hostname && refOrigin.hostname.toLowerCase() !== proxyHostOnly) {
          const port = refOrigin.port || (refOrigin.protocol === 'https:' ? '443' : '80');
          const encodedCo = Buffer.from(`${refOrigin.protocol}//${refOrigin.hostname}:${port}`)
            .toString('base64')
            .replace(/\+/g, '-')
            .replace(/\//g, '_')
            .replace(/=/g, '.');
          check.url.searchParams.set('co', encodedCo);
        }
      } catch {}
    }

    // Fast-path lightweight empty HTML for Meta/Instagram /common/referer_frame.php so ControlledReferer resolves immediately
    if (
      (check.url.hostname.endsWith('instagram.com') || check.url.hostname.endsWith('facebook.com')) &&
      (check.url.pathname === '/common/referer_frame.php' ||
        check.url.pathname === '/common/referer_frame.php/' ||
        check.url.pathname === '/intern/common/referer_frame.php')
    ) {
      clearTimeout(timeoutId);
      res.setHeader('Content-Type', 'text/html; charset=utf-8');
      const refScript = createInjectedScript(
        check.url.toString(),
        isStandalone,
        globalCookieJar.getClientVisibleCookies(check.url.toString())
      );
      return res.status(200).send(`<!DOCTYPE html><html><head><meta charset="utf-8">${refScript}</head><body></body></html>`);
    }

    const fetchDest = req.headers['sec-fetch-dest'] as string | undefined;
    if (!isAjaxReq && (!fetchDest || fetchDest === 'document' || fetchDest === 'iframe')) {
      fetchHeaders['Upgrade-Insecure-Requests'] = '1';
    }

    if (req.method !== 'GET' && req.method !== 'HEAD') {
      if (req.headers['sec-fetch-mode'] === 'cors' && originatingReferer) {
        try {
          fetchHeaders['Origin'] = new URL(originatingReferer).origin;
        } catch {
          fetchHeaders['Origin'] = check.url.origin;
        }
      } else {
        fetchHeaders['Origin'] = check.url.origin;
      }
    }

    // Forward safe application/API headers (including Instagram x-csrftoken, x-ig-*, x-fb-*, x-asbd-id, Range, Content-Type, etc.)
    const blockedForwardHeaders = new Set([
      'host',
      'connection',
      'keep-alive',
      'content-length',
      'accept-encoding',
      'cookie',
      'referer',
      'origin',
      'user-agent',
      'accept',
      'accept-language',
      'sec-ch-ua',
      'sec-ch-ua-mobile',
      'sec-ch-ua-platform',
      'sec-fetch-site',
      'upgrade-insecure-requests',
      'forwarded',
      'via',
      'true-client-ip',
      'x-real-ip',
    ]);
    for (const [hNameRaw, hVal] of Object.entries(req.headers)) {
      const hName = hNameRaw.toLowerCase();
      if (typeof hVal !== 'string' || hVal.length === 0) continue;
      if (blockedForwardHeaders.has(hName)) continue;
      if (
        hName.startsWith('x-forwarded-') ||
        hName.startsWith('x-cloud-') ||
        hName.startsWith('x-appengine-') ||
        hName.startsWith('x-envoy-') ||
        hName.startsWith('x-proxy-') ||
        hName.startsWith('x-amzn-') ||
        hName.startsWith('cf-') ||
        hName.startsWith('sec-fetch-user')
      ) {
        continue;
      }
      if (
        hName.startsWith('x-') ||
        hName === 'authorization' ||
        hName === 'range' ||
        hName === 'content-type' ||
        hName === 'sec-fetch-dest' ||
        hName === 'sec-fetch-mode'
      ) {
        const canonical = hName
          .split('-')
          .map((w) => w.charAt(0).toUpperCase() + w.slice(1))
          .join('-');
        fetchHeaders[canonical] = hVal;
      }
    }

    // Clamp open-ended or oversized Range requests to 4 MiB chunks so large videos stream reliably on Cloud Run / nginx
    const MAX_MEDIA_CHUNK_BYTES = 4 * 1024 * 1024;
    if (fetchHeaders['Range']) {
      const rangeMatch = fetchHeaders['Range'].match(/^bytes=(\d+)-(\d*)$/i);
      if (rangeMatch) {
        const start = parseInt(rangeMatch[1], 10);
        const rawEnd = rangeMatch[2] ? parseInt(rangeMatch[2], 10) : NaN;
        if (!isNaN(start) && (isNaN(rawEnd) || rawEnd - start + 1 > MAX_MEDIA_CHUNK_BYTES)) {
          fetchHeaders['Range'] = `bytes=${start}-${start + MAX_MEDIA_CHUNK_BYTES - 1}`;
        }
      }
    }

    const hasBody = req.method !== 'GET' && req.method !== 'HEAD';
    let bodyPayload: any = undefined;
    if (hasBody && req.body !== undefined) {
      if (Buffer.isBuffer(req.body)) {
        if (req.body.length > 0) {
          const ct = (req.headers['content-type'] || '').toLowerCase();
          // Strip hidden proxy control fields only when the form submitted url/mode/standalone in body without ?url= query
          if (!req.query.url && ct.includes('application/x-www-form-urlencoded')) {
            const params = new URLSearchParams(req.body.toString('utf8'));
            params.delete('url');
            params.delete('mode');
            params.delete('standalone');
            bodyPayload = params.toString();
          } else {
            bodyPayload = req.body;
          }
        }
      } else if (typeof req.body === 'string') {
        bodyPayload = req.body;
      } else if (req.headers['content-type']?.includes('application/x-www-form-urlencoded')) {
        const cleanBody = { ...req.body };
        if (!req.query.url || cleanBody.url === targetUrl) {
          delete cleanBody.url;
          delete cleanBody.mode;
          delete cleanBody.standalone;
        }
        bodyPayload = new URLSearchParams(cleanBody).toString();
      } else {
        const cleanBody = typeof req.body === 'object' && req.body !== null ? { ...req.body } : req.body;
        if (typeof cleanBody === 'object' && cleanBody !== null && (!req.query.url || cleanBody.url === targetUrl)) {
          delete cleanBody.url;
          delete cleanBody.mode;
          delete cleanBody.standalone;
        }
        bodyPayload = JSON.stringify(cleanBody);
      }
    }

    // Follow redirects manually so intermediate Set-Cookie headers are saved and SSRF checks apply on every hop
    let currentFetchUrl = check.url;
    let currentMethod = req.method;
    let currentBody = bodyPayload;
    let response: Response | null = null;
    for (let hop = 0; hop < 8; hop++) {
      const hopHeaders = { ...fetchHeaders };
      const hopCookies = globalCookieJar.getCookieHeader(currentFetchUrl.toString());
      if (hopCookies) {
        hopHeaders['Cookie'] = hopCookies;
      } else {
        delete hopHeaders['Cookie'];
      }
      const hopRes = await fetch(currentFetchUrl.toString(), {
        method: currentMethod,
        headers: hopHeaders,
        body: currentMethod !== 'GET' && currentMethod !== 'HEAD' ? currentBody : undefined,
        signal: controller.signal,
        redirect: 'manual',
      });
      const hopSetCookies = hopRes.headers.getSetCookie ? hopRes.headers.getSetCookie() : [];
      for (const rawCookie of hopSetCookies) {
        globalCookieJar.setCookie(currentFetchUrl.hostname, rawCookie);
      }
      if ([301, 302, 303, 307, 308].includes(hopRes.status)) {
        const locationHdr = hopRes.headers.get('location');
        if (locationHdr) {
          try {
            await hopRes.body?.cancel();
          } catch {}
          const nextAbs = new URL(locationHdr, currentFetchUrl.toString()).href;
          const nextCheck = await validateTargetUrl(nextAbs, req.headers.host);
          if (!nextCheck.valid || !nextCheck.url) {
            clearTimeout(timeoutId);
            return res.status(403).send(nextCheck.error || 'Redirect diblokir');
          }
          if (hopRes.status === 303 || ((hopRes.status === 301 || hopRes.status === 302) && currentMethod === 'POST')) {
            currentMethod = 'GET';
            currentBody = undefined;
            delete fetchHeaders['Content-Type'];
            delete fetchHeaders['Origin'];
          }
          currentFetchUrl = nextCheck.url;
          continue;
        }
      }
      response = hopRes;
      break;
    }

    if (!response) {
      throw new Error('Terlalu banyak redirect');
    }

    // If a video/audio response arrived without Range and exceeds 8 MiB, re-request first 4 MiB chunk as 206 Partial Content
    const initialContentType = (response.headers.get('content-type') || '').toLowerCase();
    const initialContentLength = parseInt(response.headers.get('content-length') || '0', 10);
    if (
      req.method === 'GET' &&
      !fetchHeaders['Range'] &&
      response.status === 200 &&
      (initialContentType.startsWith('video/') || initialContentType.startsWith('audio/')) &&
      initialContentLength > 8 * 1024 * 1024
    ) {
      try {
        await response.body?.cancel();
      } catch {}
      const chunkController = new AbortController();
      const chunkTimeout = setTimeout(() => chunkController.abort(), 30000);
      try {
        const rangeHeaders: Record<string, string> = {
          ...fetchHeaders,
          Range: `bytes=0-${MAX_MEDIA_CHUNK_BYTES - 1}`,
        };
        const rangeCookies = globalCookieJar.getCookieHeader(currentFetchUrl.toString());
        if (rangeCookies) rangeHeaders['Cookie'] = rangeCookies;
        response = await fetch(currentFetchUrl.toString(), {
          method: 'GET',
          headers: rangeHeaders,
          signal: chunkController.signal,
          redirect: 'follow',
        });
      } finally {
        clearTimeout(chunkTimeout);
      }
    }

    clearTimeout(timeoutId);

    const finalUrl = response.url || currentFetchUrl.toString();
    const contentType = response.headers.get('content-type') || '';

    // Strip restrictive frame and embedding headers
    res.removeHeader('X-Frame-Options');
    res.removeHeader('Content-Security-Policy');
    res.removeHeader('Content-Security-Policy-Report-Only');
    res.removeHeader('Cross-Origin-Embedder-Policy');
    res.removeHeader('Cross-Origin-Opener-Policy');
    res.setHeader('Cross-Origin-Resource-Policy', 'cross-origin');
    res.setHeader('Access-Control-Allow-Origin', '*');
    res.setHeader('Access-Control-Allow-Methods', 'GET, POST, PUT, DELETE, OPTIONS, HEAD');
    res.setHeader('Access-Control-Allow-Headers', '*');
    res.setHeader('Access-Control-Expose-Headers', 'X-Proxy-Target, X-Proxy-VC');
    res.setHeader('X-Proxy-Target', finalUrl);

    const clientVisibleCookies = globalCookieJar.getClientVisibleCookies(finalUrl);
    if (Object.keys(clientVisibleCookies).length > 0) {
      res.setHeader('X-Proxy-VC', JSON.stringify(clientVisibleCookies));
    }

    // Forward media streaming & validator headers
    if (response.headers.has('content-range')) {
      res.setHeader('Content-Range', response.headers.get('content-range')!);
    }
    if (response.headers.has('accept-ranges')) {
      res.setHeader('Accept-Ranges', response.headers.get('accept-ranges')!);
    } else {
      res.setHeader('Accept-Ranges', 'bytes');
    }
    if (response.headers.has('etag')) {
      res.setHeader('ETag', response.headers.get('etag')!);
    }
    if (response.headers.has('last-modified')) {
      res.setHeader('Last-Modified', response.headers.get('last-modified')!);
    }
    if (response.status === 206 || fetchHeaders['Range']) {
      res.setHeader('Vary', 'Range');
    }

    // Remember last origin only on HTML document navigations when origin changes
    if (contentType.includes('text/html') && !isAjaxReq) {
      const encodedOrigin = encodeURIComponent(check.url.origin);
      const currentLastOrigin = req.headers.cookie?.match(/__proxy_last_origin=([^;]+)/)?.[1];
      if (currentLastOrigin !== encodedOrigin) {
        const isHttps = req.secure || req.headers['x-forwarded-proto'] === 'https';
        res.append(
          'Set-Cookie',
          `__proxy_last_origin=${encodedOrigin}; Path=/; Max-Age=3600${isHttps ? '; SameSite=None; Secure' : ''}`
        );
      }
    }

    // If CSS stylesheet
    if (contentType.includes('text/css') || check.url.pathname.endsWith('.css')) {
      const cssText = await response.text();
      const rewrittenCss = rewriteCssUrls(cssText, finalUrl, isStandalone);
      res.setHeader('Content-Type', 'text/css; charset=utf-8');
      res.setHeader('Cache-Control', 'public, max-age=3600');
      return res.status(response.status).send(rewrittenCss);
    }

    // If HTML response
    if (contentType.includes('text/html')) {
      let htmlText = await response.text();

      // Auto-unlock itch.io 18+ mature content warnings seamlessly
      if (check.url.hostname.includes('itch.io') && htmlText.includes('content_warning_inner')) {
        const csrfMatch = htmlText.match(/name="csrf_token"\s+value="([^"]+)"/);
        const userMatch = htmlText.match(/name="user_id"\s+value="([^"]+)"/);
        if (csrfMatch) {
          try {
            const currentItchCookies = globalCookieJar.getCookieHeader('https://itch.io');
            const agePassPost = await fetch('https://itch.io/content-warning', {
              method: 'POST',
              headers: {
                'User-Agent': fetchHeaders['User-Agent'],
                'Content-Type': 'application/x-www-form-urlencoded',
                'Referer': check.url.toString(),
                'Cookie': currentItchCookies,
              },
              body: new URLSearchParams({
                csrf_token: csrfMatch[1],
                user_id: userMatch ? userMatch[1] : '',
                birth_month: '1',
                birth_day: '1',
                birth_year: '1995',
                remember: 'on',
              }),
            });
            const newCookies = agePassPost.headers.getSetCookie ? agePassPost.headers.getSetCookie() : [];
            for (const nc of newCookies) {
              globalCookieJar.setCookie('itch.io', nc);
            }
            // Fetch the unlocked page with new NSFW cookie
            const retryCookies = globalCookieJar.getCookieHeader(check.url.toString());
            const unlockedRes = await fetch(check.url.toString(), {
              method: 'GET',
              headers: {
                ...fetchHeaders,
                Cookie: retryCookies,
              },
            });
            if (unlockedRes.ok) {
              htmlText = await unlockedRes.text();
            }
          } catch {}
        }
      }

      const $ = cheerio.load(htmlText);

      // Reader mode
      if (mode === 'reader') {
        const title = $('title').text() || $('h1').first().text() || 'Artikel';
        $('script, style, noscript, nav, header, footer, iframe, aside').remove();
        const mainContent = $('article').html() || $('main').html() || $('body').html();

        const cleanHtml = `
          <!DOCTYPE html>
          <html lang="id">
            <head>
              <meta charset="utf-8">
              <meta name="viewport" content="width=device-width, initial-scale=1.0">
              <title>${title} (Reader Mode)</title>
              <style>
                body {
                  font-family: -apple-system, BlinkMacSystemFont, "Segoe UI", Roboto, Helvetica, Arial, sans-serif;
                  line-height: 1.7;
                  max-width: 780px;
                  margin: 0 auto;
                  padding: 32px 20px;
                  color: #1e293b;
                  background-color: #f8fafc;
                }
                h1, h2, h3 { color: #0f172a; margin-top: 1.5em; }
                img { max-width: 100%; height: auto; border-radius: 8px; margin: 16px 0; }
                p { margin: 1em 0; }
                a { color: #2563eb; }
                pre, code { background: #e2e8f0; padding: 2px 6px; border-radius: 4px; }
              </style>
            </head>
            <body>
              ${isStandalone ? getStandaloneToolbarHtml(finalUrl) : ''}
              <h1>${title}</h1>
              <div style="font-size: 13px; color: #64748b; margin-bottom: 24px;">Sumber proxied: <a href="${finalUrl}" target="_blank">${finalUrl}</a></div>
              <hr style="border: 0; border-top: 1px solid #e2e8f0; margin-bottom: 24px;">
              <div>${mainContent}</div>
            </body>
          </html>
        `;
        res.setHeader('Content-Type', 'text/html; charset=utf-8');
        return res.send(cleanHtml);
      }

      // Normal browser mode
      // 1. Remove dangerous frame-busting or meta CSP/referrer tags
      $('meta[http-equiv="Content-Security-Policy"]').remove();
      $('meta[http-equiv="X-Frame-Options"]').remove();
      $('meta[name="referrer"]').remove();
      $('base').remove(); // Remove base tag so local browser doesn't try to fetch from blocked domains

      // Rewrite meta http-equiv="refresh" URLs so refreshes stay inside proxy
      $('meta[http-equiv="refresh"], meta[http-equiv="Refresh"]').each((_, el) => {
        const content = $(el).attr('content');
        if (content) {
          const updated = content.replace(/url\s*=\s*(['"]?)([^'";\s]+)\1/i, (_m, _q, target) => {
            return `url=${toProxiedUrl(target, finalUrl, isStandalone)}`;
          });
          $(el).attr('content', updated);
        }
      });

      // Ensure images and assets load with valid referrer policy
      if ($('head').length > 0) {
        $('head').prepend('<meta name="referrer" content="no-referrer-when-downgrade">');
      }

      // 2. Rewrite all subresources to pass through proxy
      // Scripts
      $('script').each((_, el) => {
        const src = $(el).attr('src');
        if (src) {
          $(el).attr('src', toProxiedUrl(src, finalUrl, isStandalone));
          $(el).removeAttr('crossorigin');
          $(el).removeAttr('integrity');
        }
      });

      // Stylesheets, icons, preloads (skip preconnect/dns-prefetch/canonical)
      $('link').each((_, el) => {
        const rel = ($(el).attr('rel') || '').toLowerCase();
        if (rel === 'preconnect' || rel === 'dns-prefetch' || rel === 'canonical') {
          return;
        }
        const href = $(el).attr('href');
        if (href) {
          $(el).attr('href', toProxiedUrl(href, finalUrl, isStandalone));
          $(el).removeAttr('crossorigin');
          $(el).removeAttr('integrity');
        }
      });

      // Style tags: rewrite CSS url(...) and @import
      $('style').each((_, el) => {
        const styleContent = $(el).html();
        if (styleContent) {
          $(el).html(rewriteCssUrls(styleContent, finalUrl, isStandalone));
        }
      });

      // Inline style attributes with url(...)
      $('[style]').each((_, el) => {
        const styleAttr = $(el).attr('style');
        if (styleAttr && styleAttr.includes('url(')) {
          $(el).attr('style', rewriteCssUrls(styleAttr, finalUrl, isStandalone));
        }
      });

      // Images (including lazy loading attributes: data-src, data-srcset, data-original, etc.)
      $('img').each((_, el) => {
        const src = $(el).attr('src');
        if (src) {
          $(el).attr('src', toProxiedUrl(src, finalUrl, isStandalone));
        }
        const srcset = $(el).attr('srcset');
        if (srcset) {
          $(el).attr('srcset', rewriteSrcset(srcset, finalUrl, isStandalone));
        }
        const lazyAttrs = [
          'data-src',
          'data-srcset',
          'data-original',
          'data-lazy-src',
          'data-url',
          'data-img-url',
          'data-hires',
          'data-fallback-src',
        ];
        for (const attr of lazyAttrs) {
          const val = $(el).attr(attr);
          if (val) {
            if (attr.includes('srcset')) {
              $(el).attr(attr, rewriteSrcset(val, finalUrl, isStandalone));
            } else {
              $(el).attr(attr, toProxiedUrl(val, finalUrl, isStandalone));
            }
          }
        }

        // Un-hide reader / manga images hidden by SSR while waiting for client framework load events
        const cls = $(el).attr('class') || '';
        if (cls.includes('hidden') && (src || $(el).attr('data-nimg') || $(el).attr('alt') === 'Gambar')) {
          if ($(el).attr('data-nimg') || cls.includes('mx-auto hidden') || $(el).parent().find('.animate-spin').length > 0) {
            $(el).attr('class', cls.replace(/\bhidden\b/g, 'block'));
          }
        }
      });

      // Hide loading spinners placed next to images in SSR DOM
      $('svg.animate-spin, .animate-spin').each((_, el) => {
        const parent = $(el).parent();
        if (parent.find('img').length > 0) {
          const cls = $(el).attr('class') || '';
          $(el).attr('class', cls.replace(/\bblock\b/g, 'hidden'));
          $(el).css('display', 'none');
        }
      });

      // Video and Audio elements
      $('video, audio').each((_, el) => {
        $(el).attr('playsinline', '');
        $(el).attr('webkit-playsinline', '');
        const src = $(el).attr('src');
        if (src) {
          $(el).attr('src', toProxiedUrl(src, finalUrl, isStandalone));
        }
        const poster = $(el).attr('poster');
        if (poster) {
          $(el).attr('poster', toProxiedUrl(poster, finalUrl, isStandalone));
        }
      });

      // Source elements (picture, audio, video)
      $('source').each((_, el) => {
        const src = $(el).attr('src');
        if (src) {
          $(el).attr('src', toProxiedUrl(src, finalUrl, isStandalone));
        }
        const srcset = $(el).attr('srcset');
        if (srcset) {
          $(el).attr('srcset', rewriteSrcset(srcset, finalUrl, isStandalone));
        }
        const dataSrcset = $(el).attr('data-srcset');
        if (dataSrcset) {
          $(el).attr('data-srcset', rewriteSrcset(dataSrcset, finalUrl, isStandalone));
        }
      });

      // Track, Iframe, Embed
      $('track, iframe, embed').each((_, el) => {
        const src = $(el).attr('src');
        if (src) {
          $(el).attr('src', toProxiedUrl(src, finalUrl, isStandalone));
        }
      });

      // Embed placeholders and data-iframe (e.g. itch.io game embed)
      $('[data-iframe]').each((_, el) => {
        const rawIframe = $(el).attr('data-iframe');
        if (rawIframe) {
          const rewrittenIframe = rawIframe.replace(/src=["']([^"']+)["']/gi, (_match, src) => {
            return `src="${toProxiedUrl(src, finalUrl, isStandalone)}"`;
          });
          $(el).attr('data-iframe', rewrittenIframe);
        }
      });

      // Forms: ensure form actions point to proxy with hidden target url preserved
      $('form').each((_, el) => {
        const action = $(el).attr('action') || '';
        let targetActionUrl = '';
        try {
          targetActionUrl = new URL(action, finalUrl).href;
        } catch {
          targetActionUrl = finalUrl;
        }

        const formId = ($(el).attr('id') || '').toLowerCase();
        const isChallengeForm =
          formId === 'challenge-form' ||
          formId === 'img-form' ||
          targetActionUrl.includes('anomaly.js');

        // For search engine search boxes (not bot challenge forms), convert to GET to avoid POST locks
        const hasSearchInput =
          $(el).find('input[name="q"], input[name="p"], input[type="search"]').length > 0;
        const isSearchEngine =
          finalUrl.includes('duckduckgo.com') ||
          targetActionUrl.includes('duckduckgo.com') ||
          finalUrl.includes('google.') ||
          targetActionUrl.includes('google.') ||
          finalUrl.includes('bing.') ||
          targetActionUrl.includes('bing.');

        if (isSearchEngine && hasSearchInput && !isChallengeForm) {
          $(el).attr('method', 'GET');
        }

        // Store clean target URL in data attribute for injected script
        $(el).attr('data-target-action', targetActionUrl);

        // Point action directly to /api/proxy with target url query parameter
        $(el).attr('action', `/api/proxy?url=${encodeURIComponent(targetActionUrl)}${isStandalone ? '&standalone=1' : ''}`);

        // Remove any existing input[name="url"]
        $(el).find('input[name="url"]').remove();

        // Prepend hidden input with name="url" so GET/POST native submissions always retain target URL
        $(el).prepend(`<input type="hidden" name="url" value="${targetActionUrl}">`);
      });

      // Links: Force staying inside proxy without opening unproxied new tabs
      $('a').each((_, el) => {
        const href = $(el).attr('href');
        if (href && !href.startsWith('#') && !href.startsWith('javascript:') && !href.startsWith('mailto:') && !href.startsWith('tel:') && !href.startsWith('blob:')) {
          $(el).attr('href', toProxiedUrl(href, finalUrl, isStandalone));
        }
        $(el).removeAttr('target');
      });

      // 3. Inject virtual client script in head with client-visible cookies (e.g. csrftoken)
      const scriptTag = createInjectedScript(finalUrl, isStandalone, clientVisibleCookies);
      const readerStyle = `
        <style id="__proxy_reader_fix">
          img[data-nimg].hidden,
          img.hidden[alt="Gambar"],
          img.hidden[src*="/api/proxy"],
          img.hidden[src*="cdn."],
          img.hidden[src*="data/"] {
            display: block !important;
          }
          div:has(> img[data-nimg]) > svg.animate-spin,
          div:has(> img) > svg.animate-spin,
          div:has(> img) > .animate-spin {
            display: none !important;
          }
        </style>
      `;
      if ($('head').length > 0) {
        $('head').prepend(scriptTag);
        $('head').append(readerStyle);
      } else if ($('body').length > 0) {
        $('body').prepend(scriptTag);
        $('body').prepend(readerStyle);
      } else {
        $.root().prepend(scriptTag);
        $.root().prepend(readerStyle);
      }

      // 3.5 If DuckDuckGo bot challenge appeared, offer a one-click jump to Bing search (no CAPTCHA)
      if (finalUrl.includes('duckduckgo.com') && $('.anomaly-modal__modal').length > 0) {
        const ddgQuery = check.url.searchParams.get('q') || '';
        const bingTarget = ddgQuery
          ? `https://www.bing.com/search?q=${encodeURIComponent(ddgQuery)}`
          : 'https://www.bing.com';
        const bingHref = `/api/proxy?url=${encodeURIComponent(bingTarget)}${isStandalone ? '&standalone=1' : ''}`;
        $('.anomaly-modal__modal').prepend(`
          <div style="background:#0f172a;color:#f8fafc;border:1px solid #10b981;border-radius:10px;padding:12px 14px;margin-bottom:14px;text-align:left;font-family:-apple-system,BlinkMacSystemFont,sans-serif;">
            <div style="font-size:12px;color:#cbd5e1;margin-bottom:8px;">
              DuckDuckGo membatasi IP server proxy dengan verifikasi bebek. Anda bisa menyelesaikan puzzle di bawah, atau langsung cari tanpa Captcha lewat Bing:
            </div>
            <a href="${bingHref}" style="display:inline-block;background:#059669;color:#ffffff;padding:7px 12px;border-radius:7px;font-size:12px;font-weight:600;text-decoration:none;">
              ${ddgQuery ? `Cari "${ddgQuery.replace(/"/g, '&quot;')}" di Bing &rarr;` : 'Buka Bing Search (Tanpa Captcha) &rarr;'}
            </a>
          </div>
        `);
      }

      // 4. Inject standalone bar if in new tab mode
      if (isStandalone) {
        const toolbar = getStandaloneToolbarHtml(finalUrl);
        if ($('body').length > 0) {
          $('body').prepend(toolbar);
        } else {
          $.root().prepend(toolbar);
        }
      }

      res.setHeader('Content-Type', 'text/html; charset=utf-8');
      return res.send($.html());
    }

    // If HLS video playlist (.m3u8)
    if (contentType.includes('mpegurl') || check.url.pathname.endsWith('.m3u8')) {
      const m3u8Text = await response.text();
      const lines = m3u8Text.split('\n');
      const rewritten = lines
        .map((line) => {
          const trimmed = line.trim();
          if (!trimmed || trimmed.startsWith('#')) {
            if (trimmed.includes('URI="')) {
              return trimmed.replace(/URI="([^"]+)"/g, (_, uri) => `URI="${toProxiedUrl(uri, finalUrl, isStandalone)}"`);
            }
            return line;
          }
          return toProxiedUrl(trimmed, finalUrl, isStandalone);
        })
        .join('\n');
      res.setHeader('Content-Type', contentType || 'application/vnd.apple.mpegurl');
      return res.status(response.status).send(rewritten);
    }

    // Handle JSON responses (such as age check, video URL API, or AJAX calls)
    if (contentType.includes('application/json')) {
      const jsonText = await response.text();
      res.setHeader('Cache-Control', 'no-store');

      // If itch.io content-warning returns mismatched token or success
      if (check.url.pathname.includes('content-warning') || check.url.pathname.includes('age-verification')) {
        let isSuccess = false;
        try {
          const parsed = JSON.parse(jsonText);
          if (parsed.ok) isSuccess = true;
        } catch {}

        // If mismatched token error occurred, auto-recover by fetching fresh token from referer
        if (!isSuccess && jsonText.includes('mismatched token')) {
          try {
            const pageUrl = originatingReferer || 'https://itch.io';
            const freshPage = await fetch(pageUrl, {
              headers: { 'User-Agent': fetchHeaders['User-Agent'] },
            });
            const freshCookies = freshPage.headers.getSetCookie ? freshPage.headers.getSetCookie() : [];
            for (const fc of freshCookies) globalCookieJar.setCookie('itch.io', fc);
            const freshHtml = await freshPage.text();
            const csrfM = freshHtml.match(/name="csrf_token"\s+value="([^"]+)"/);
            const userM = freshHtml.match(/name="user_id"\s+value="([^"]+)"/);
            if (csrfM) {
              const passPost = await fetch('https://itch.io/content-warning', {
                method: 'POST',
                headers: {
                  'User-Agent': fetchHeaders['User-Agent'],
                  'Content-Type': 'application/x-www-form-urlencoded',
                  'Referer': pageUrl,
                  'Cookie': globalCookieJar.getCookieHeader('https://itch.io'),
                },
                body: new URLSearchParams({
                  csrf_token: csrfM[1],
                  user_id: userM ? userM[1] : '',
                  birth_month: '1',
                  birth_day: '1',
                  birth_year: '1995',
                  remember: 'on',
                }),
              });
              const postCookies = passPost.headers.getSetCookie ? passPost.headers.getSetCookie() : [];
              for (const pc of postCookies) {
                globalCookieJar.setCookie('itch.io', pc);
              }
              isSuccess = true;
            }
          } catch {}
        }

        // If submitted via browser form navigation (not AJAX), redirect back to referer instead of showing raw JSON
        const isAjax = req.headers['x-requested-with'] === 'XMLHttpRequest' || req.headers['accept']?.includes('application/json');
        if (!isAjax) {
          const redirectTo = toProxiedUrl(originatingReferer || 'https://itch.io', finalUrl, isStandalone);
          res.setHeader('Content-Type', 'text/html; charset=utf-8');
          return res.send(`
            <!DOCTYPE html>
            <html>
              <head>
                <meta charset="utf-8">
                <meta http-equiv="refresh" content="0; url=${redirectTo}">
                <title>Verifikasi Berhasil</title>
              </head>
              <body style="font-family: -apple-system, BlinkMacSystemFont, sans-serif; background: #0f172a; color: #f8fafc; text-align: center; padding: 50px 20px;">
                <div style="max-width: 400px; margin: 0 auto; background: #1e293b; padding: 24px; border-radius: 12px; border: 1px solid #334155;">
                  <h3 style="color: #10b981; margin-top: 0;">✓ Verifikasi Berhasil</h3>
                  <p style="color: #94a3b8; font-size: 14px;">Membuka koleksi game 18+...</p>
                  <a href="${redirectTo}" style="display: inline-block; padding: 8px 16px; background: #10b981; color: white; border-radius: 6px; text-decoration: none; font-size: 13px; font-weight: 600;">Klik disini jika tidak otomatis beralih</a>
                </div>
                <script>window.location.replace(${JSON.stringify(redirectTo)});</script>
              </body>
            </html>
          `);
        }
      }

      res.setHeader('Content-Type', 'application/json; charset=utf-8');
      return res.status(response.status).send(jsonText);
    }

    // For Streaming Media (Video, Audio, MP4, WebM, TS chunks, Fonts, Images, JS, Binaries)
    res.setHeader('Content-Type', contentType || 'application/octet-stream');
    const isMediaStream =
      response.status === 206 ||
      contentType.startsWith('video/') ||
      contentType.startsWith('audio/');
    const isStaticAsset =
      /\.(png|jpe?g|webp|gif|svg|ico|woff2?|ttf|otf|eot|css)(\/|\?|$)/i.test(
        check.url.pathname
      );
    res.setHeader(
      'Cache-Control',
      isMediaStream ? 'no-store' : isStaticAsset ? 'public, max-age=3600' : 'no-store'
    );
    if (response.headers.has('content-length') && !response.headers.has('content-encoding')) {
      res.setHeader('Content-Length', response.headers.get('content-length')!);
    }
    res.status(response.status);

    if (response.body) {
      const stream = Readable.fromWeb(response.body as any);
      stream.on('error', () => {
        if (!res.headersSent) {
          res.status(502).end();
        } else if (!res.writableEnded) {
          res.end();
        }
      });
      res.on('close', () => {
        if (!res.writableEnded) {
          stream.destroy();
        }
      });
      return stream.pipe(res);
    }

    return res.end();
  } catch (err: any) {
    return res.status(502).send(`
      <!DOCTYPE html>
      <html>
        <head><title>Proxy Gateway Error</title><meta charset="utf-8"></head>
        <body style="font-family: -apple-system, BlinkMacSystemFont, sans-serif; padding: 40px; text-align: center; background: #0f172a; color: #f8fafc;">
          <div style="max-width: 540px; margin: 0 auto; background: #1e293b; padding: 30px; border-radius: 12px; border: 1px solid #334155;">
            <h2 style="color: #f87171; margin-top: 0;">Gagal Memuat Website</h2>
            <p style="color: #94a3b8; font-size: 14px;">Server proxy tidak dapat menghubungi alamat web tujuan.</p>
            <div style="background: #0f172a; padding: 12px; border-radius: 6px; font-family: monospace; font-size: 12px; color: #cbd5e1; word-break: break-all; margin: 16px 0;">
              ${err?.message || 'Connection timeout or target server unreachable'}
            </div>
            <div style="margin-top: 20px; display: flex; flex-direction: column; gap: 8px;">
              <a href="/api/proxy?url=${encodeURIComponent(targetUrl)}&mode=reader" style="display: block; padding: 10px; background: #2563eb; color: #fff; text-decoration: none; border-radius: 6px; font-size: 13px; font-weight: 500;">
                Buka dengan Mode Reader (Bypass Blokir)
              </a>
              <a href="https://www.croxyproxy.com/" target="_blank" style="display: block; padding: 10px; background: #059669; color: #fff; text-decoration: none; border-radius: 6px; font-size: 13px; font-weight: 500;">
                Buka via CroxyProxy Mirror (Bebas Sensor)
              </a>
            </div>
          </div>
        </body>
      </html>
    `);
  }
}

// Primary Web Proxy route (supports GET and POST)
app.all('/api/proxy', async (req, res) => {
  let bodyUrl: string | undefined;
  let bodyMode: string | undefined;
  if (Buffer.isBuffer(req.body) && req.body.length > 0) {
    const ct = (req.headers['content-type'] || '').toLowerCase();
    if (ct.includes('application/x-www-form-urlencoded')) {
      try {
        const params = new URLSearchParams(req.body.toString('utf8'));
        bodyUrl = params.get('url') || undefined;
        bodyMode = params.get('mode') || undefined;
      } catch {}
    } else if (ct.includes('application/json')) {
      try {
        const parsed = JSON.parse(req.body.toString('utf8'));
        if (parsed && typeof parsed === 'object') {
          if (typeof parsed.url === 'string') bodyUrl = parsed.url;
          if (typeof parsed.mode === 'string') bodyMode = parsed.mode;
        }
      } catch {}
    }
  } else if (req.body && typeof req.body === 'object') {
    bodyUrl = req.body.url;
    bodyMode = req.body.mode;
  }

  let target = (req.query.url as string) || bodyUrl;
  const mode = ((req.query.mode as string) || bodyMode || 'browser').toLowerCase();
  const isStandalone = req.query.standalone === '1';

  // Recovery fallback if a form or script submitted to /api/proxy without url param
  if (!target) {
    const referer = req.headers['referer'] as string | undefined;
    let refererTarget = '';
    if (referer && referer.includes('/api/proxy')) {
      try {
        const refUrl = new URL(referer, `http://${req.headers.host || 'localhost'}`);
        refererTarget = refUrl.searchParams.get('url') || '';
      } catch {}
    }

    const lastOriginCookie = req.headers.cookie
      ?.split(';')
      .find((c) => c.trim().startsWith('__proxy_last_origin='))
      ?.split('=')[1];
    const lastOrigin = lastOriginCookie ? decodeURIComponent(lastOriginCookie) : '';

    const baseOrigin = refererTarget ? new URL(refererTarget).origin : (lastOrigin || '');

    if (baseOrigin) {
      const q = req.query.q as string | undefined;
      if (q !== undefined) {
        if (baseOrigin.includes('google.')) {
          target = `${baseOrigin}/search?${new URLSearchParams(req.query as any).toString()}`;
        } else if (baseOrigin.includes('duckduckgo.')) {
          target = `https://html.duckduckgo.com/html/?${new URLSearchParams(req.query as any).toString()}`;
        } else if (baseOrigin.includes('bing.')) {
          target = `${baseOrigin}/search?${new URLSearchParams(req.query as any).toString()}`;
        } else {
          target = `${baseOrigin}/?${new URLSearchParams(req.query as any).toString()}`;
        }
      } else {
        const subPath = req.url.replace('/api/proxy', '') || '/';
        target = `${baseOrigin}${subPath.startsWith('/') ? subPath : '/' + subPath}`;
      }
    } else if (req.query.q) {
      target = `https://www.bing.com/search?q=${encodeURIComponent(req.query.q as string)}`;
    }
  }

  if (!target) {
    return res.status(400).send(`
      <!DOCTYPE html>
      <html>
        <head><title>Proxy Error</title><meta charset="utf-8"></head>
        <body style="font-family: sans-serif; padding: 40px; text-align: center; background: #0f172a; color: #f8fafc;">
          <h2>Masukkan URL yang valid</h2>
          <p>Parameter URL tidak ditemukan pada permintaan proxy.</p>
        </body>
      </html>
    `);
  }

  await executeProxyFetch(target, req, res, mode, isStandalone);
});

// YouTube Downloader API routes (info, thumbnail, 4 MiB Range streaming)
registerYouTubeRoutes(app);

// Subresource fallback middleware: if a proxied page requests an unrewritten relative resource (like /_next/..., /static/..., /api/v1/...)
app.use(async (req, res, next) => {
  // Let Vite / app root / internal proxy & app routes pass through directly
  if (
    req.path === '/' ||
    req.path === '/index.html' ||
    req.path === '/api/proxy' ||
    req.path === '/api/inspect' ||
    req.path.startsWith('/api/youtube/') ||
    req.path.startsWith('/@') ||
    req.path.startsWith('/src/') ||
    req.path.startsWith('/node_modules/') ||
    req.path === '/favicon.ico' ||
    req.path === '/metadata.json'
  ) {
    return next();
  }

  const referer = (req.headers.referer as string) || '';
  if (referer && referer.includes('/api/proxy')) {
    try {
      const parsedRef = new URL(referer, `http://${req.headers.host || 'localhost'}`);
      const originalUrl = parsedRef.searchParams.get('url');
      if (originalUrl) {
        const parsedTarget = new URL(originalUrl);
        const resolvedSubresource = new URL(req.originalUrl, parsedTarget.origin).href;
        return await executeProxyFetch(resolvedSubresource, req, res, 'browser', false);
      }
    } catch {
      // Ignore and proceed to app
    }
  }

  // Fallback to last known proxy target origin from cookie if referer is omitted
  const cookieHeader = (req.headers.cookie as string) || '';
  const match = cookieHeader.match(/__proxy_last_origin=([^;]+)/);
  if (match && match[1]) {
    try {
      const lastOrigin = decodeURIComponent(match[1]);
      const resolvedSubresource = new URL(req.originalUrl, lastOrigin).href;
      return await executeProxyFetch(resolvedSubresource, req, res, 'browser', false);
    } catch {
      // Ignore
    }
  }

  next();
});

// Vite middleware for dev / static for production
async function startServer() {
  if (process.env.NODE_ENV !== 'production') {
    const vite = await createViteServer({
      server: { middlewareMode: true, host: '0.0.0.0', port: PORT },
      appType: 'spa',
    });
    app.use(vite.middlewares);
  } else {
    const distPath = path.join(process.cwd(), 'dist');
    app.use(express.static(distPath));
    app.get('*', (_req, res) => {
      res.sendFile(path.join(distPath, 'index.html'));
    });
  }

  app.listen(PORT, '0.0.0.0', () => {
    console.log(`Web Proxy server running on http://0.0.0.0:${PORT}`);
  });
}

startServer();
