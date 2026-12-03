# MusicForge Web

React app for browsing lead sheets. Optimized for iPad music stand use.

## Quick Start

```bash
npm install
npm run dev      # http://localhost:5180 (5173 is reserved for other projects — see vite.config.ts)
```

Uses deployed backend at https://musicforge.fly.dev via Vite proxy.

## Deployment

Auto-deploys to Firebase Hosting on push to `main` via GitHub Actions workflow.

## Features

- **5-Tab Navigation:** Browse, Spin, Setlists, History, More (settings)
- **Song Browser:** Search, infinite scroll, hover/long-press actions
- **Setlists:** Create, share (public/private), deep-linkable URLs
- **PDF Viewer:** iPad-optimized with auto-hide nav, pinch zoom, swipe gestures
- **Multi-instrument:** Each user sees charts in their instrument's transposition + clef
- **PWA Support:** Full-screen mode, add to home screen

## Tech Stack

React 19, TypeScript, Tailwind CSS, React Query, Supabase, react-pdf, Vite

## Structure

```
src/
├── components/
│   ├── BottomNav.tsx       # 4-context navigation
│   ├── Header.tsx          # Slim header with search
│   ├── SongList.tsx        # Song grid (1/2/3 columns)
│   ├── SongListItem.tsx    # Card with hover/long-press actions
│   ├── AddToSetlistModal.tsx
│   ├── SetlistManager.tsx  # List/create/delete setlists
│   ├── SetlistViewer.tsx   # View setlist, prefetch PDFs
│   ├── PDFViewer.tsx       # iPad-optimized viewer
│   └── GenerateModal.tsx   # Custom key picker
├── services/
│   ├── api.ts              # Backend API client
│   └── setlistService.ts   # Supabase setlist operations
├── hooks/                  # React Query hooks
├── contexts/               # Auth context
├── types/                  # TypeScript types
└── App.tsx                 # Context switching, routing
```

## Contexts

- **Browse** - Search songs, view PDFs, add to setlist
- **Spin** - Random song practice (placeholder)
- **Setlist** - View/edit setlists, perform mode
- **More** - Settings, about, sign out
