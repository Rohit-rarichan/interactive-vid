# EchoChamber AI — Video Generator

Takes structured tweet JSON from two opposing viewpoints and generates a CNN-style debate video using Gemini, Veo, and ffmpeg.

**Flow:** Tweet JSON → Gemini writes debate script → Veo generates video clips → ffmpeg burns captions and stitches clips

---

## Prerequisites

- Node.js 18+
- ffmpeg with libfreetype (for caption burning)
- A Gemini API key with access to:
  - `gemini-2.5-flash` (script generation)
  - `veo-3.0-fast-generate-001` (video generation, requires Tier 3+)
  - `nano-banana-pro-preview` (character image generation)

### Install ffmpeg (macOS)

```bash
brew install ffmpeg-full
```

---

## Setup

```bash
git clone https://github.com/aashiryarai/echochamberai-vidgenerator.git
cd echochamberai-vidgenerator
npm install
```

---

## Running

```bash
GEMINI_API_KEY=your_key_here npm start
```

Server runs at `http://localhost:3001`. Open `index.html` in your browser (or serve it statically).

---

## API

### `POST /api/start`

Generate a debate video from tweet data.

**Request body:**
```json
{
  "tweetData": {
    "viewpoint_a": { "label": "Side A label", "query": "..." },
    "viewpoint_b": { "label": "Side B label", "query": "..." },
    "postsA": [
      {
        "id": "...",
        "text": "tweet text",
        "author": { "name": "...", "username": "..." },
        "public_metrics": { "like_count": 42 }
      }
    ],
    "postsB": [ ... ]
  }
}
```

**Response:**
```json
{
  "sessionId": "uuid",
  "videoUrl": "/clips/uuid_final.mp4",
  "povs": [...],
  "script": [...],
  "viewpoints": { "a": {...}, "b": {...} }
}
```

### `POST /api/redirect`

Steer the debate in a new direction based on viewer input.

**Request body:**
```json
{
  "sessionId": "uuid",
  "userInput": "Ask them about the economic impact"
}
```

### `GET /api/session/:sessionId`

Retrieve stored session data (script, povs, history).

---

## Test Scripts

Test individual components without running the full server:

```bash
# Test script generation only (no video, fast)
GEMINI_API_KEY=your_key node test-script.js

# Test Nano Banana character image generation
GEMINI_API_KEY=your_key node test-images.js

# Test ffmpeg caption burning
node test-captions.js
```

---

## Characters

Two fixed, gender-neutral characters appear in every video. Their **names stay constant** across all topics; only their **stances** change per debate:

| Speaker | Appearance | Role |
|---|---|---|
| Alex Rivera | South Asian, teal blazer | Political Analyst |
| Jordan Chen | East Asian, burgundy blazer | Policy Strategist |

---

## Notes

- Veo generation is rate-limited to 10 requests/minute (Tier 3). Videos with more than 10 script chunks are automatically trimmed.
- Generated clips are saved to `./clips/` and sessions to `./sessions.json` (both git-ignored).
- The tweet scraping/fetching is handled by a separate partner service — this repo only handles script + video generation.
