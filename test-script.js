// Run: GEMINI_API_KEY=... node test-script.js
// Tests script generation only, no video

const GEMINI_KEY = process.env.GEMINI_API_KEY;
const GEMINI_URL = 'https://generativelanguage.googleapis.com/v1beta';

const testData = {"viewpoint_a":{"label":"AI benefits and future progress","query":"AI benefit future -is:retweet -is:reply"},"viewpoint_b":{"label":"AI dangers and future threats","query":"AI dangerous threat -is:retweet -is:reply"},"postsA":[{"id":"2037137839088165202","text":"From more job opportunities to access to advanced skills and technology, AI is helping citizens grow, learn, and stay future ready.","author":{"name":"Digital India","username":"_DigitalIndia"},"public_metrics":{"like_count":11}},{"id":"2037030634447913164","text":"AI is not perfect. ASI, AGI, or AMI will have far more benefit than flaws. Chicken Little says the sky is falling but in fact the Earth will not be destroyed. The future is bright","author":{"name":"Harry Hawk","username":"hhawk"},"public_metrics":{"like_count":2}},{"id":"2037461669677502576","text":"AI runs on your data. So why don't you own it? Perle is redefining this — where users control, own, and benefit from their data. The future is sovereign.","author":{"name":"SiNgarapu","username":"ganesh121007"},"public_metrics":{"like_count":1}}],"postsB":[{"id":"2036519682346205189","text":"Forget the AI jobpocalypse. Its real threat to the future of work could be much more dangerous","author":{"name":"Bloomberg","username":"business"},"public_metrics":{"like_count":11}},{"id":"2036747087027843385","text":"Rapid advances in AI coding poses an existential threat to our industry","author":{"name":"Left Curve Capital","username":"CurveCap"},"public_metrics":{"like_count":26}},{"id":"2037591297406668886","text":"AI isn't the biggest threat. The real danger is invasion of thoughts. The real question is whether humans can keep their thoughts their own","author":{"name":"Kumar","username":"wanderer_2014"},"public_metrics":{"like_count":0}}]};

async function gemini(prompt) {
  const res = await fetch(
    `${GEMINI_URL}/models/gemini-2.5-flash:generateContent?key=${GEMINI_KEY}`,
    {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({
        contents: [{ parts: [{ text: prompt }] }],
        generationConfig: { temperature: 0.8, maxOutputTokens: 4000 },
      }),
    }
  );
  const data = await res.json();
  if (!res.ok) throw new Error(data.error?.message);
  return data.candidates[0].content.parts[0].text.trim();
}

async function buildDebateScript(data) {
  const sideA = data.postsA.map(p => `"${p.text}" — @${p.author.username} (${p.public_metrics.like_count} likes)`).join('\n');
  const sideB = data.postsB.map(p => `"${p.text}" — @${p.author.username} (${p.public_metrics.like_count} likes)`).join('\n');

  const prompt = `You are a CNN debate producer. Two pundits are debating live on air.

SIDE A — "${data.viewpoint_a.label}":
${sideA}

SIDE B — "${data.viewpoint_b.label}":
${sideB}

Rules:
- Exactly 2 speakers. Speaker A defends: "${data.viewpoint_a.label}". Speaker B defends: "${data.viewpoint_b.label}".
- Give each speaker a realistic name and title (e.g. "James Carville - Political Strategist")
- 5 back-and-forth exchanges, strictly alternating, Speaker A goes first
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
    { "name": "Full Name - Title", "stance": "one sentence summary", "color": "blue" },
    { "name": "Full Name - Title", "stance": "one sentence summary", "color": "red" }
  ],
  "script": [
    { "speaker": "Full Name", "line": "what they say" }
  ]
}

Output ONLY valid JSON, nothing else.`;

  const res = await gemini(prompt);
  const text = res.replace(/```json\n?|```/g, '').trim();
  return JSON.parse(text);
}

const result = await buildDebateScript(testData);
console.log('\n=== POVs ===');
result.povs.forEach(p => console.log(`${p.name}: ${p.stance}`));
console.log('\n=== SCRIPT ===');
result.script.forEach(s => console.log(`${s.speaker}: "${s.line}"`));

// Dry-run: show exactly what clips would be sent to Veo
function chunkLine(line, maxWords = 20) {
  const words = line.split(' ');
  if (words.length <= maxWords) return [line];
  const chunks = [];
  for (let i = 0; i < words.length; i += maxWords) {
    chunks.push(words.slice(i, i + maxWords).join(' '));
  }
  return chunks;
}
console.log('\n=== VEO CLIPS (dry run) ===');
let total = 0;
for (const { speaker, line } of result.script) {
  const chunks = chunkLine(line);
  chunks.forEach((chunk) => {
    total++;
    const words = chunk.split(' ').length;
    console.log(`  [${total}] ${speaker} (${words}w): "${chunk}"`);
  });
}
console.log(`\nTotal clips: ${total} — ${total <= 10 ? '✓ within 10 RPM limit' : `✗ exceeds 10 RPM limit by ${total - 10}`}`);
