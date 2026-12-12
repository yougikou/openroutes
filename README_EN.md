# OpenRoutes - Your Decentralized Outdoor Log 🌲🚵‍♂️

Explore nature, record your tracks, completely free and in your control.

[![日本語](https://img.shields.io/badge/lang-日本語-green.svg)](./README_JP.md)
[![English](https://img.shields.io/badge/lang-English-blue.svg)](./README_EN.md)
[![中文](https://img.shields.io/badge/lang-中文-red.svg)](./README.md)

[🌐 Visit Official Site](https://yougikou.github.io/openroutes/)

## 🌟 What is OpenRoutes?

OpenRoutes is a **Serverless** outdoor route sharing platform, built on React Native (Expo).

Unlike other platforms, **we use GitHub as our database**. This means:
- **Completely Free**: No subscription fees, no ads.
- **Data Autonomy**: Your route data is stored in a public GitHub repository, not a closed private server.
- **Community Driven**: Every Issue is a route, every Comment is an interaction.

## 📖 User Guide: How to use

Just 3 simple steps to start your decentralized outdoor journey.

### 1. Connect your GitHub Account 🔗
Tap the **Setting** tab at the bottom, then tap **Connect** to log in.
- **Why login is needed?** To prevent abuse and bypass API limits, we need to verify your identity.
- **Permissions**: We need read and write permissions for Issues so you can post routes and comments.

### 2. Explore Routes (Explore) 🗺️
Browse hiking and cycling routes shared by the community on the home page.
- **Map Mode**: Click a route in the list to enter the detailed map page.
- **Download Data**: Supports exporting **GPX** or **KML** files to import into your watch or GPS device.

### 3. Share Your Footprints (Share) 📝
Click the **Share** tab at the bottom to upload your record.
- **Upload File**: Select your `.gpx` or `.kml` file.
- **Auto Parse**: System automatically calculates distance, climb, and duration.
- **Add Photos**: Upload photos of the scenery; images are resized, compressed, and stripped of EXIF metadata before submission.
- **Publish**: Click submit, and your route will be automatically generated as a GitHub Issue!

---

## 🔒 How is Data Saved?

OpenRoutes uses a unique **Git-as-Backend** architecture:

1.  **Route Metadata**: Title, description, difficulty, etc., are stored in the body of a **GitHub Issue** (YAML format).
2.  **Route Files (GeoJSON)**: Files are temporarily uploaded to **GitHub Releases** (`inbox`), then archived to the `assets` branch by an Action.
3.  **Images**: Images follow the same GitHub staging and archive flow into `assets/images`; Imgur is not used.

---

## 🛠️ Deployment & Development Guide

If you are a developer, or want to deploy your own OpenRoutes instance, please refer to the following steps.

### Prerequisites
-   Node.js (v22+ recommended)
-   npm

### Installation
```bash
npm install
```

### Configuration

#### Local Development (`.env`)
Copy `.env.example` to `.env` and configure the data source and authentication gateway:

```ini
# The GitHub username of the data source repository owner (e.g. yougikou)
EXPO_PUBLIC_GITHUB_OWNER=your_github_username
# The name of the data source repository (e.g. openroutes-data)
EXPO_PUBLIC_GITHUB_REPO=your_repo_name
# Public Client ID of your GitHub OAuth app
EXPO_PUBLIC_GITHUB_CLIENT_ID=your_github_oauth_client_id
# Root URL of the matching Cloudflare Worker (no endpoint path)
EXPO_PUBLIC_GITHUB_AUTH_WORKER_URL=https://your-worker.your-account.workers.dev
```

#### GitHub Actions Secrets (For CI/CD)
If using GitHub Actions for automated builds, you need to add Secrets in the repository settings:

- `EXPO_PUBLIC_GITHUB_OWNER`: GitHub username for the data source.
- `EXPO_PUBLIC_GITHUB_REPO`: Repository name for the data source.
- `EXPO_PUBLIC_GITHUB_CLIENT_ID`: Public Client ID of your GitHub OAuth app.
- `EXPO_PUBLIC_GITHUB_AUTH_WORKER_URL`: Root URL of your Cloudflare Worker.
- `ACCESS_TOKEN`: (Optional) If the data source is in a private repository or a different repository, a PAT with read/write permissions is required.

Set `EXPO_PUBLIC_GITHUB_CLIENT_ID` and `EXPO_PUBLIC_GITHUB_AUTH_WORKER_URL` as GitHub Actions Variables (or Secrets) as well. For self-hosting, configure the Worker OAuth Client ID, data repository, and `CORS_ALLOWED_ORIGINS` in `worker/wrangler.toml`.

### Run Project
```bash
# Run Web version
npm run web

# Run iOS / Android (Requires Expo Go)
npm run ios
npm run android
```

---

## 🚀 Roadmap

We are committed to building the purest outdoor community. Here is our development roadmap:

### ✅ Phase 1: Core Features (Completed)
- [x] **GitHub Login & Auth**: Secure OAuth flow.
- [x] **GPX/KML Parsing**: Automatic distance and duration calculation on the frontend.
- [x] **Map Visualization**: Leaflet-based interactive map.
- [x] **Issue CMS**: Content management using GitHub Issues.
- [x] **PWA Support**: Installable to home screen, basic offline functionality.
- [x] **Multilingual Support**: Switch between English, Japanese, and Chinese.
- [x] **Smart Filtering**: Filter routes by type, difficulty, distance, and duration.

### ✅ Phase 2: Decentralized Submissions & Experience Upgrade (Completed)
- [x] **GitHub Image Storage**: Images are resized, compressed, stripped of EXIF metadata, and archived to the `assets` branch without Imgur.
- [x] **Open Contributions**: Any GitHub user can submit through the Worker; per-user rate limits and cleanup for definite pre-publication failures are in place.
- [x] **Self-hosting Configuration**: OAuth Client ID, Worker URL, and allowed CORS origins are deployment-configurable.
- [x] **Offline Route Caching and Dark Mode**: Route GeoJSON is saved locally and route tile references are cleaned up; the standard OSM source caches normal browsing only and is not prefetched.
- [x] **Daily Full Route Index Rebuild**: The index is not updated immediately; new and closed routes appear in the next daily run.

### 🔮 Phase 3: Ecosystem Expansion (Future)
- [ ] **Multi-repo Support**: Allow users to switch data sources in settings (e.g., "View my private repo" vs "View community picks").
- [ ] **Social Interaction**: Directly render Issue comments in the app, support likes and discussions.
- [ ] **Event Organization**: Issue-based event registration function.

---

### ❤️ Purpose
Nature belongs to everyone. We believe that high-quality outdoor route information should not be blocked by paywalls. OpenRoutes was built for all friends who love hiking, cycling, and exploring—let information flow freely, and let footprints spread across mountains and rivers.
