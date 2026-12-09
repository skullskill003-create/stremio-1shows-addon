# 1Shows.watch Stremio Addon

A plug-and-play Stremio addon that fetches movies and TV series from [1shows.watch](https://1shows.watch).

## Features

- 🎬 **Movies Catalog** - Browse and search movies from 1shows.watch
- 📺 **TV Series Catalog** - Browse and search TV series with seasons/episodes
- 🔍 **Search Support** - Filter by genre
- 🎥 **Direct Streaming** - Plays content directly in Stremio
- ⚡ **Cached Responses** - Fast loading with 5-minute cache
- 🐳 **Docker Ready** - One-command deployment

## Quick Start

### Option 1: Local Development (Node.js)

```bash
# Clone or navigate to the addon directory
cd stremio-1shows-addon

# Install dependencies
npm install

# Start the addon server
npm start
```

The addon will be available at `http://localhost:7000/manifest.json`

### Option 2: Docker (Recommended)

```bash
# Build the image
docker build -t stremio-1shows-addon .

# Run the container
docker run -d -p 7000:7000 --name stremio-1shows stremio-1shows-addon
```

Or use Docker Compose:
```bash
docker-compose up -d
```

### Option 3: One-liner with npx (No Installation)

```bash
npx --yes github:yourusername/stremio-1shows-addon
```

## Installation in Stremio

1. **Open Stremio** (Desktop or Web)
2. Go to **Addons** → **Community Addons**
3. Click the **"+"** button or "Install from URL"
4. Paste the manifest URL:
   - Local: `http://localhost:7000/manifest.json`
   - Docker: `http://your-server-ip:7000/manifest.json`
   - Production: `https://your-domain.com/manifest.json`
5. Click **Install**

## Configuration

### Environment Variables

| Variable | Default | Description |
|----------|---------|-------------|
| `PORT` | `7000` | Server port |
| `BASE_URL` | `https://1shows.watch` | Source website URL |
| `CACHE_TTL` | `300000` | Cache TTL in milliseconds (5 min) |

### Docker Environment

```bash
docker run -d \
  -p 7000:7000 \
  -e PORT=7000 \
  -e CACHE_TTL=600000 \
  --name stremio-1shows \
  stremio-1shows-addon
```

## API Endpoints

| Endpoint | Description |
|----------|-------------|
| `GET /manifest.json` | Addon manifest |
| `GET /health` | Health check |
| `GET /catalog/movie/1shows-movies.json` | Movies catalog |
| `GET /catalog/series/1shows-series.json` | Series catalog |
| `GET /meta/movie/{id}.json` | Movie metadata |
| `GET /meta/series/{id}.json` | Series metadata |
| `GET /stream/movie/{id}.json` | Movie streams |
| `GET /stream/series/{id}.json` | Series streams |

## Development

```bash
# Install dependencies
npm install

# Run in development mode with auto-reload
npm run dev

# Run tests (if any)
npm test
```

## Project Structure

```
stremio-1shows-addon/
├── index.js          # Main addon server
├── package.json      # Dependencies and scripts
├── Dockerfile        # Docker configuration
├── docker-compose.yml # Docker Compose configuration
└── README.md         # This file
```

## Troubleshooting

### Addon not showing content
- Check if 1shows.watch is accessible from your network
- Verify the server logs for scraping errors
- Try clearing Stremio cache (Settings → Clear Cache)

### Streams not playing
- Some streams may require a referrer header
- Try opening the stream URL directly in browser first
- Check if your ISP blocks the streaming domains

### Docker issues
```bash
# View logs
docker logs stremio-1shows

# Restart container
docker restart stremio-1shows
```

## Disclaimer

This addon scrapes content from 1shows.watch. Use responsibly and ensure compliance with your local laws and the website's terms of service. The addon does not host any content.

## License

MIT License - Feel free to modify and distribute.