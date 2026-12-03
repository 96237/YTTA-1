import React from 'react';
import { Bookmark, Star, Trash2 } from 'lucide-react';
import { HistoryItem } from '../types';

interface BookmarksBarProps {
  onSelectUrl: (url: string) => void;
  favorites: HistoryItem[];
  onAddFavorite: () => void;
  onRemoveFavorite: (id: string) => void;
  currentUrl: string;
  isFavorited: boolean;
}

const PRESET_SITES = [
  { name: 'Bing', url: 'https://www.bing.com' },
  { name: 'Wikipedia', url: 'https://id.wikipedia.org' },
  { name: 'Google', url: 'https://www.google.com' },
  { name: 'TikTok', url: 'https://www.tiktok.com' },
  { name: 'Hacker News', url: 'https://news.ycombinator.com' },
  { name: 'GitHub', url: 'https://github.com' },
  { name: 'BBC News', url: 'https://www.bbc.com/indonesia' },
  { name: 'DuckDuckGo', url: 'https://duckduckgo.com' },
];

export const BookmarksBar: React.FC<BookmarksBarProps> = ({
  onSelectUrl,
  favorites,
  onAddFavorite,
  onRemoveFavorite,
  currentUrl,
  isFavorited,
}) => {
  return (
    <div id="proxy-bookmarks-bar" className="w-full bg-slate-900/90 border-b border-slate-800/80 px-3 py-1.5 flex items-center gap-2 overflow-x-auto text-xs text-slate-400 no-scrollbar">
      <div className="flex items-center gap-1 text-slate-500 shrink-0 font-medium mr-1">
        <Bookmark className="w-3.5 h-3.5" />
        <span>Pintasan:</span>
      </div>

      <div className="flex items-center gap-1.5 shrink-0">
        {PRESET_SITES.map((site) => (
          <button
            key={site.name}
            type="button"
            onClick={() => onSelectUrl(site.url)}
            className="px-2.5 py-1 rounded-md bg-slate-800/70 hover:bg-slate-700 hover:text-slate-100 text-slate-300 transition-colors whitespace-nowrap cursor-pointer text-xs"
          >
            {site.name}
          </button>
        ))}
      </div>

      {favorites.length > 0 && (
        <>
          <div className="h-3 w-px bg-slate-800 shrink-0 mx-1" />
          <div className="flex items-center gap-1.5 shrink-0">
            {favorites.filter((fav) => fav && typeof fav.url === 'string').map((fav) => (
              <div
                key={fav.id || fav.url}
                className="group flex items-center gap-1 px-2 py-0.5 rounded-md bg-amber-950/40 border border-amber-900/40 text-amber-200 text-xs shrink-0"
              >
                <button
                  type="button"
                  onClick={() => onSelectUrl(fav.url)}
                  className="hover:underline cursor-pointer truncate max-w-[120px]"
                  title={fav.url}
                >
                  {fav.title || fav.url.replace(/^https?:\/\//, '')}
                </button>
                <button
                  type="button"
                  onClick={() => onRemoveFavorite(fav.id)}
                  className="opacity-60 group-hover:opacity-100 hover:text-red-400 p-0.5 cursor-pointer"
                  title="Hapus favorit"
                >
                  <Trash2 className="w-3 h-3" />
                </button>
              </div>
            ))}
          </div>
        </>
      )}

      {currentUrl && (
        <button
          type="button"
          onClick={onAddFavorite}
          disabled={isFavorited}
          className={`ml-auto shrink-0 flex items-center gap-1 px-2 py-1 rounded-md text-xs transition-colors cursor-pointer ${
            isFavorited
              ? 'text-amber-400 bg-amber-950/50'
              : 'text-slate-400 hover:text-amber-300 hover:bg-slate-800'
          }`}
          title={isFavorited ? 'Tersimpan di favorit' : 'Simpan ke favorit'}
        >
          <Star className={`w-3.5 h-3.5 ${isFavorited ? 'fill-amber-400' : ''}`} />
          <span className="hidden sm:inline">{isFavorited ? 'Favorit' : 'Simpan'}</span>
        </button>
      )}
    </div>
  );
};
