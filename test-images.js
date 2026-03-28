// Test Nano Banana character image generation
// Run: GEMINI_API_KEY=... node test-images.js

import { writeFileSync } from 'fs';

const GEMINI_KEY = process.env.GEMINI_API_KEY;
const GEMINI_URL = 'https://generativelanguage.googleapis.com/v1beta';

const CHARACTER_PROMPTS = [
  'Professional headshot of a person in their 30s, South Asian appearance, short dark hair, androgynous features, wearing a teal blazer, sitting at a modern TV news studio desk, bright broadcast lighting, looking directly at camera, photorealistic',
  'Professional headshot of a person in their 40s, East Asian appearance, short light-brown hair, androgynous features, wearing a burgundy blazer, sitting at a modern TV news studio desk, bright broadcast lighting, looking directly at camera, photorealistic',
];

async function generateCharacterImage(index) {
  console.log(`Generating character ${index + 1}...`);
  const res = await fetch(
    `${GEMINI_URL}/models/nano-banana-pro-preview:generateContent?key=${GEMINI_KEY}`,
    {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({
        contents: [{ parts: [{ text: CHARACTER_PROMPTS[index] }] }],
        generationConfig: { responseModalities: ['IMAGE'], temperature: 1 },
      }),
    }
  );
  const data = await res.json();
  if (!res.ok) throw new Error(data.error?.message || 'Nano Banana error');
  const part = data.candidates?.[0]?.content?.parts?.find(p => p.inlineData);
  if (!part) throw new Error('No image returned: ' + JSON.stringify(data).slice(0, 300));
  return part.inlineData;
}

for (let i = 0; i < 2; i++) {
  const img = await generateCharacterImage(i);
  const ext = img.mimeType.split('/')[1];
  const filename = `test-character-${i + 1}.${ext}`;
  writeFileSync(filename, Buffer.from(img.data, 'base64'));
  console.log(`✓ Saved ${filename} (${img.mimeType})`);
}
console.log('\nOpen the files to check if the characters look right.');
