// server.js
// Accepts tweet JSON → Gemini writes debate script → Veo generates video

import 'dotenv/config';
import express from 'express';
import cors from 'cors';
import { execFile } from 'child_process';
import { promisify } from 'util';
import { randomUUID } from 'crypto';
import { readFileSync, writeFileSync, existsSync, mkdirSync } from 'fs';
import { writeFile } from 'fs/promises';
import { fileURLToPath } from 'url';
import { dirname } from 'path';
import path from 'path';

const exec = promisify(execFile);
const __dirname = dirname(fileURLToPath(import.meta.url));
const FFMPEG = 'C:\\Users\\admin\\AppData\\Local\\Microsoft\\WinGet\\Packages\\Gyan.FFmpeg_Microsoft.Winget.Source_8wekyb3d8bbwe\\ffmpeg-8.1-full_build\\bin\\ffmpeg.exe';

const app = express();
app.use(cors());
app.use(express.json());

const GEMINI_KEY = process.env.GEMINI_API_KEY;
const GEMINI_URL = 'https://generativelanguage.googleapis.com/v1beta';
const DB_FILE = './sessions.json';

function loadDB() {
  if (!existsSync(DB_FILE)) return {};
  return JSON.parse(readFileSync(DB_FILE, 'utf8'));
}
function saveDB(db) {
  writeFileSync(DB_FILE, JSON.stringify(db, null, 2));
}

// ─────────────────────────────────────────────────────────────────────────────
// POST /api/start
// Body: { tweetData: { viewpoint_a, viewpoint_b, postsA, postsB } }
// Returns: { sessionId, videoUrl, povs, script, viewpoints }
// ─────────────────────────────────────────────────────────────────────────────
app.post('/api/start', async (req, res) => {
  const { tweetData } = req.body;
  if (!tweetData) return res.status(400).json({ error: 'tweetData required' });

  try {
    console.log(`[server] building script for: ${tweetData.viewpoint_a?.label} vs ${tweetData.viewpoint_b?.label}`);
    const { povs, script } = await buildDebateScript(tweetData, null);
    console.log(`[server] script ready — ${script.length} lines`);

    const videoUrl = await generateFullVideo(script, povs);
    console.log(`[server] video ready: ${videoUrl}`);

    const sessionId = randomUUID();
    const db = loadDB();
    db[sessionId] = { tweetData, povs, script, history: [] };
    saveDB(db);

    res.json({ sessionId, videoUrl, povs, script, viewpoints: { a: tweetData.viewpoint_a, b: tweetData.viewpoint_b } });
  } catch (err) {
    console.error('[start]', err.message);
    res.status(500).json({ error: err.message });
  }
});

// ─────────────────────────────────────────────────────────────────────────────
// POST /api/redirect
// Body: { sessionId, userInput }
// Returns: { videoUrl, script, povs }
// ─────────────────────────────────────────────────────────────────────────────
app.post('/api/redirect', async (req, res) => {
  const { sessionId, userInput } = req.body;
  if (!sessionId || !userInput) return res.status(400).json({ error: 'sessionId and userInput required' });

  const db = loadDB();
  const session = db[sessionId];
  if (!session) return res.status(404).json({ error: 'Session not found' });

  try {
    session.history.push(userInput);

    const { povs, script } = await buildDebateScript(session.tweetData, session.history);
    const videoUrl = await generateFullVideo(script, povs);

    session.script = script;
    session.povs = povs;
    saveDB(db);

    res.json({ videoUrl, script, povs });
  } catch (err) {
    console.error('[redirect]', err.message);
    res.status(500).json({ error: err.message });
  }
});

// ─────────────────────────────────────────────────────────────────────────────
// GET /api/session/:sessionId
// ─────────────────────────────────────────────────────────────────────────────
app.get('/api/session/:sessionId', (req, res) => {
  const db = loadDB();
  const session = db[req.params.sessionId];
  if (!session) return res.status(404).json({ error: 'Not found' });
  res.json(session);
});

// ─────────────────────────────────────────────────────────────────────────────
// POST /api/ask
// Body: { sessionId, question, speakerIndex }
// Returns: { videoUrl, script }
// ─────────────────────────────────────────────────────────────────────────────
app.post('/api/ask', async (req, res) => {
  const { sessionId, question, speakerIndex = 0 } = req.body;
  if (!sessionId || !question) return res.status(400).json({ error: 'sessionId and question required' });

  const db = loadDB();
  const session = db[sessionId];
  if (!session) return res.status(404).json({ error: 'Session not found' });

  try {
    const idx = Math.max(0, Math.min(1, speakerIndex));
    console.log(`[server] viewer question for speaker ${idx}: "${question}"`);
    const { script } = await buildAnswerScript(session.tweetData, question, idx);
    console.log(`[server] answer script ready — ${script.length} lines`);
    const videoUrl = await generateResponseVideo(script, session.povs, idx);
    console.log(`[server] answer video ready: ${videoUrl}`);
    res.json({ videoUrl, script });
  } catch (err) {
    console.error('[ask]', err.message);
    res.status(500).json({ error: err.message });
  }
});

// ─────────────────────────────────────────────────────────────────────────────
// FIXED CHARACTERS — same every session, only stance changes per topic
// ─────────────────────────────────────────────────────────────────────────────
const SPEAKERS = [
  { name: 'Alex Rivera', title: 'Political Analyst' },
  { name: 'Jordan Chen', title: 'Policy Strategist' },
];

// ─────────────────────────────────────────────────────────────────────────────
// SCRIPT GENERATION
// ─────────────────────────────────────────────────────────────────────────────

async function buildDebateScript(tweetData, history) {
  const sideA = tweetData.postsA.map(p => `"${p.text}" — @${p.author.username} (${p.public_metrics.like_count} likes)`).join('\n');
  const sideB = tweetData.postsB.map(p => `"${p.text}" — @${p.author.username} (${p.public_metrics.like_count} likes)`).join('\n');

  const historyText = history?.length
    ? `\nThe viewer has redirected the debate:\n${history.map((h, i) => `${i + 1}. "${h}"`).join('\n')}\nIncorporate this naturally.`
    : '';

  const prompt = `You are a CNN debate producer. Two pundits are debating live on air.

SIDE A — "${tweetData.viewpoint_a.label}":
${sideA}

SIDE B — "${tweetData.viewpoint_b.label}":
${sideB}
${historyText}

Rules:
- Exactly 2 speakers. Speaker A is "${SPEAKERS[0].name}" and defends: "${tweetData.viewpoint_a.label}". Speaker B is "${SPEAKERS[1].name}" and defends: "${tweetData.viewpoint_b.label}".
- Always use exactly these names in the script — do not invent new names
- 5 back-and-forth exchanges, strictly alternating, ${SPEAKERS[0].name} goes first
- Each line must be under 15 words — one punchy sentence, natural spoken TV debate style
- STRICT: count the words, do not exceed 15 words per line
- Each line must directly respond to the previous point — build the argument step by step
- Use plain language anyone can understand, no jargon
- When referencing something specific (an endorsement, a vote, a record), name it briefly so viewers have context
- Pull the actual arguments and facts from the tweets — don't invent positions
- Tone: confident and pointed, not shouting — like two smart people who genuinely disagree
- No filler openers — don't start lines with "Well,", "Look,", "I think", "The fact is"

Respond in this exact JSON format:
{
  "povs": [
    { "name": "${SPEAKERS[0].name}", "stance": "one sentence summary of their position on this topic", "color": "blue" },
    { "name": "${SPEAKERS[1].name}", "stance": "one sentence summary of their position on this topic", "color": "red" }
  ],
  "script": [
    { "speaker": "${SPEAKERS[0].name}", "line": "what they say" }
  ]
}

Output ONLY valid JSON, nothing else.`;

  const res = await gemini(prompt, 0.8, 4000);
  const text = res.replace(/```json\n?|```/g, '').trim();
  try {
    return JSON.parse(text);
  } catch (e) {
    console.error('[gemini] raw response:', text);
    throw new Error('Gemini returned invalid JSON: ' + text.slice(0, 200));
  }
}

// ─────────────────────────────────────────────────────────────────────────────
// GEMINI HELPER
// ─────────────────────────────────────────────────────────────────────────────

async function gemini(prompt, temperature = 0.7, maxTokens = 500) {
  const res = await fetch(
    `${GEMINI_URL}/models/gemini-2.5-flash:generateContent?key=${GEMINI_KEY}`,
    {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({
        contents: [{ parts: [{ text: prompt }] }],
        generationConfig: { temperature, maxOutputTokens: maxTokens },
      }),
    }
  );
  const rawText = await res.text();
  let data;
  try { data = JSON.parse(rawText); } catch {
    throw new Error('Gemini non-JSON response: ' + rawText.slice(0, 300));
  }
  if (!res.ok) throw new Error(data.error?.message || 'Gemini error');
  const content = data.candidates?.[0]?.content?.parts?.[0]?.text;
  if (!content) throw new Error('Gemini empty response: ' + JSON.stringify(data).slice(0, 300));
  return content.trim();
}

// ─────────────────────────────────────────────────────────────────────────────
// VIDEO GENERATION
// ─────────────────────────────────────────────────────────────────────────────

// Splits a line into ~18-word chunks so each fits in 8 seconds
function chunkLine(line, maxWords = 20) {
  const words = line.split(' ');
  if (words.length <= maxWords) return [line];
  const chunks = [];
  for (let i = 0; i < words.length; i += maxWords) {
    chunks.push(words.slice(i, i + maxWords).join(' '));
  }
  return chunks;
}

// Character descriptions for Nano Banana image generation — gender neutral
const CHARACTER_PROMPTS = [
  'Professional headshot of a person in their 30s, South Asian appearance, short dark hair, androgynous features, wearing a teal blazer, sitting at a modern TV news studio desk, bright broadcast lighting, looking directly at camera, photorealistic',
  'Professional headshot of a person in their 40s, East Asian appearance, short light-brown hair, androgynous features, wearing a burgundy blazer, sitting at a modern TV news studio desk, bright broadcast lighting, looking directly at camera, photorealistic',
];

// Generate a character reference image using Nano Banana
async function generateCharacterImage(characterIndex) {
  const res = await fetch(
    `${GEMINI_URL}/models/nano-banana-pro-preview:generateContent?key=${GEMINI_KEY}`,
    {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({
        contents: [{ parts: [{ text: CHARACTER_PROMPTS[characterIndex % 2] }] }],
        generationConfig: { responseModalities: ['IMAGE'], temperature: 1 },
      }),
    }
  );
  const data = await res.json();
  if (!res.ok) throw new Error(data.error?.message || 'Nano Banana error');
  const part = data.candidates?.[0]?.content?.parts?.find(p => p.inlineData);
  if (!part) throw new Error('Nano Banana returned no image');
  return part.inlineData; // { mimeType, data (base64) }
}

// Build a Veo prompt using a reference image for character consistency
function buildLinePrompt(speakerIndex, line) {
  const descriptions = [
    'a person with short dark hair, androgynous features, teal blazer',
    'a person with short light-brown hair, androgynous features, burgundy blazer',
  ];
  return `Professional TV news broadcast studio, bright lighting, blurred cityscape background. ${descriptions[speakerIndex % 2]} sits at the news desk, looks directly at camera, and says: "${line}". Broadcast quality, cinematic news panel framing, no text overlays.`;
}

// Burns a lower-third caption onto a video clip using ffmpeg
async function burnCaption(inputPath, chyronText, outputPath) {
  const safeText = chyronText.replace(/\\/g, '\\\\').replace(/'/g, "\\'").replace(/:/g, '\\:').replace(/,/g, '\\,');
  await exec(FFMPEG, [
    '-i', inputPath,
    '-vf', `drawbox=x=0:y=ih-90:w=iw:h=90:color=black@0.75:t=fill,drawtext=fontfile='C\\:/Windows/Fonts/arial.ttf':fontsize=28:fontcolor=white:x=30:y=h-62:text='${safeText}'`,
    '-codec:a', 'copy',
    '-y', outputPath,
  ]);
}

// Starts a Veo job, returns operation name
async function startClip(prompt, imageData) {
  const instance = imageData
    ? { prompt, image: { bytesBase64Encoded: imageData.data, mimeType: imageData.mimeType } }
    : { prompt };
  const res = await fetch(
    // `${GEMINI_URL}/models/veo-3.0-fast-generate-001:predictLongRunning?key=${GEMINI_KEY}`,
    // `${GEMINI_URL}/models/veo-2.0-flash-001:predictLongRunning?key=${GEMINI_KEY}`,
    `${GEMINI_URL}/models/veo-3.1-generate-preview:predictLongRunning?key=${GEMINI_KEY}`,
    {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({
        instances: [instance],
        parameters: { aspectRatio: '16:9', durationSeconds: 8 },
      }),
    }
  );
  const data = await res.json();
  if (!res.ok) throw new Error(data.error?.message || 'Veo start error');
  console.log(`[veo] started: ${data.name}`);
  return data.name;
}

// Polls until done, returns remote URL or null if safety-filtered
async function pollClip(opName) {
  for (let i = 0; i < 36; i++) {
    await sleep(10_000);
    const pollRes = await fetch(`${GEMINI_URL}/${opName}?key=${GEMINI_KEY}`);
    const pollData = await pollRes.json();
    if (pollData.done) {
      console.log('[veo] poll done, raw:', JSON.stringify(pollData).slice(0, 500));
      const response = pollData.response?.generateVideoResponse;
      if (response?.raiMediaFilteredCount > 0) {
        console.warn(`[veo] clip filtered, skipping: ${opName}`);
        return null;
      }
      const uri = response?.generatedSamples?.[0]?.video?.uri;
      if (!uri) {
        console.warn('[veo] no URI in response, skipping:', JSON.stringify(response ?? null).slice(0, 300));
        return null;
      }
      return `${uri}&key=${GEMINI_KEY}`;
    }
  }
  throw new Error(`Veo timed out: ${opName}`);
}

async function downloadClip(url, dest) {
  const res = await fetch(url);
  if (!res.ok) throw new Error(`Download failed: ${res.status}`);
  const buf = await res.arrayBuffer();
  await writeFile(dest, Buffer.from(buf));
}

// Generates one clip per script line (parallel), burns captions, stitches with ffmpeg
async function generateFullVideo(script, povs) {
  const clipsDir = path.join(__dirname, 'clips');
  mkdirSync(clipsDir, { recursive: true });
  const id = randomUUID();

  // Map speaker name → { index, chyron: "Name | stance" }
  const speakerMap = {};
  povs.forEach((pov, i) => {
    const name = SPEAKERS[i]?.name ?? pov.name;
    speakerMap[pov.name] = { index: i, chyron: `${name}  |  ${pov.stance}` };
  });

  // Build job list
  const jobs = [];
  for (const { speaker, line } of script) {
    const info = speakerMap[speaker] ?? { index: 0, chyron: speaker };
    for (const chunk of chunkLine(line)) {
      jobs.push({ speakerIndex: info.index, chyron: info.chyron, chunk });
    }
  }
  if (jobs.length > 10) {
    console.warn(`[veo] trimming ${jobs.length} clips to 10`);
    jobs.splice(10);
  }
  console.log(`[veo] generating ${jobs.length} clips in parallel`);

  // Generate Nano Banana reference images for both characters
  console.log('[nano-banana] generating character reference images...');
  const characterImages = await Promise.all([
    generateCharacterImage(0).catch(e => { console.warn('[nano-banana] char 0 failed:', e.message); return null; }),
    generateCharacterImage(1).catch(e => { console.warn('[nano-banana] char 1 failed:', e.message); return null; }),
  ]);
  console.log(`[nano-banana] ${characterImages.filter(Boolean).length}/2 images ready`);

  // Start Veo jobs in batches of 10
  const opNames = [];
  for (let i = 0; i < jobs.length; i += 10) {
    const batch = jobs.slice(i, i + 10);
    if (i > 0) {
      console.log('[veo] waiting 61s before next batch...');
      await sleep(61_000);
    }
    const names = await Promise.all(
      batch.map(({ speakerIndex, chunk }) => startClip(buildLinePrompt(speakerIndex, chunk), characterImages[speakerIndex % 2]))
    );
    opNames.push(...names);
  }

  // Poll all in parallel
  const remoteUrls = await Promise.all(opNames.map(pollClip));

  // Download valid clips + burn captions in parallel
  const validJobs = jobs.filter((_, i) => remoteUrls[i] !== null);
  const validUrls = remoteUrls.filter(Boolean);
  if (validUrls.length === 0) throw new Error('All clips were filtered by safety checks');

  const clipPaths = await Promise.all(
    validUrls.map(async (url, i) => {
      const raw = path.join(clipsDir, `${id}_${i}_raw.mp4`);
      const captioned = path.join(clipsDir, `${id}_${i}.mp4`);
      await downloadClip(url, raw);
      await burnCaption(raw, validJobs[i].chyron, captioned);
      return captioned;
    })
  );
  console.log(`[veo] ${clipPaths.length} clips downloaded + captioned`);

  // Stitch with ffmpeg
  const concatFile = path.join(clipsDir, `${id}_concat.txt`);
  writeFileSync(concatFile, clipPaths.map(p => `file '${p}'`).join('\n'));
  const outputPath = path.join(clipsDir, `${id}_final.mp4`);
  await exec(FFMPEG, ['-f', 'concat', '-safe', '0', '-i', concatFile, '-c', 'copy', outputPath]);
  console.log(`[veo] stitched into ${id}_final.mp4`);

  return `/clips/${id}_final.mp4`;
}

async function buildAnswerScript(tweetData, question, speakerIndex) {
  const speaker = SPEAKERS[speakerIndex] ?? SPEAKERS[0];
  const viewpoint = speakerIndex === 0 ? tweetData.viewpoint_a : tweetData.viewpoint_b;
  const posts = speakerIndex === 0 ? tweetData.postsA : tweetData.postsB;
  const context = posts.map(p => `"${p.text}" — @${p.author.username}`).join('\n') || '(no context)';

  const prompt = `You are a CNN debate producer. A pundit is live on air and a viewer just asked them a direct question.

PUNDIT: "${speaker.name}", defending: "${viewpoint?.label}"

THEIR ARGUMENTS:
${context}

VIEWER QUESTION: "${question}"

Rules:
- Exactly 3 lines from ${speaker.name} only — a direct focused answer
- Each line strictly under 15 words — punchy, natural spoken TV style
- Stay in character, draw on their actual position
- No filler openers ("Well,", "Look,", "Great question", "I think")
- Last line feels conclusive

Respond in this exact JSON format:
{
  "script": [
    { "speaker": "${speaker.name}", "line": "what they say" }
  ]
}

Output ONLY valid JSON, nothing else.`;

  const res = await gemini(prompt, 0.8, 1500);
  const text = res.replace(/\`\`\`json\n?|\`\`\`/g, '').trim();
  try {
    return JSON.parse(text);
  } catch (e) {
    throw new Error('Gemini invalid JSON for answer: ' + text.slice(0, 200));
  }
}

// Lean video for single-speaker responses — 1 char image, max 3 clips (~24s hard cap)
async function generateResponseVideo(script, povs, speakerIndex) {
  const clipsDir = path.join(__dirname, 'clips');
  mkdirSync(clipsDir, { recursive: true });
  const id = randomUUID();

  const pov = povs[speakerIndex];
  const speakerName = SPEAKERS[speakerIndex]?.name ?? pov?.name;
  const chyron = `${speakerName}  |  ${pov?.stance ?? ''}`;

  const jobs = [];
  for (const { line } of script) {
    for (const chunk of chunkLine(line)) {
      if (jobs.length >= 3) break;
      jobs.push({ chunk });
    }
    if (jobs.length >= 3) break;
  }
  if (jobs.length === 0) throw new Error('Answer script produced no valid lines');
  console.log(`[veo] generating ${jobs.length} response clips for speaker ${speakerIndex}`);

  const charImage = await generateCharacterImage(speakerIndex).catch(e => {
    console.warn('[nano-banana] char failed:', e.message); return null;
  });

  const opNames = await Promise.all(
    jobs.map(() => startClip(buildLinePrompt(speakerIndex), charImage))
  );
  const remoteUrls = await Promise.all(opNames.map(pollClip));

  const validUrls = remoteUrls.filter(Boolean);
  if (validUrls.length === 0) throw new Error('All response clips were filtered by safety checks');

  const clipPaths = await Promise.all(
    validUrls.map(async (url, i) => {
      const raw = path.join(clipsDir, `${id}_${i}_raw.mp4`);
      const captioned = path.join(clipsDir, `${id}_${i}.mp4`);
      await downloadClip(url, raw);
      await burnCaption(raw, chyron, captioned);
      return captioned;
    })
  );

  const concatFile = path.join(clipsDir, `${id}_concat.txt`);
  writeFileSync(concatFile, clipPaths.map(p => `file '${p.replace(/\\/g, '/')}'`).join('\n'));
  const outputPath = path.join(clipsDir, `${id}_final.mp4`);
  await exec(FFMPEG, ['-f', 'concat', '-safe', '0', '-i', concatFile, '-c', 'copy', outputPath]);
  console.log(`[veo] response video stitched: ${id}_final.mp4`);
  return `/clips/${id}_final.mp4`;
}

function sleep(ms) { return new Promise(r => setTimeout(r, ms)); }

// ─────────────────────────────────────────────────────────────────────────────
// STATIC FILES
// ─────────────────────────────────────────────────────────────────────────────
app.use(express.static(__dirname));
app.use('/clips', express.static(path.join(__dirname, 'clips')));

const PORT = process.env.PORT || 3001;
app.listen(PORT, () => console.log(`[server] http://localhost:${PORT}`));
