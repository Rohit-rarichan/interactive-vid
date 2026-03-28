// Test ffmpeg caption burning
// Run: node test-captions.js
// Requires: a test video file OR generates a blank one with ffmpeg

import { execFile } from 'child_process';
import { promisify } from 'util';

const exec = promisify(execFile);

async function burnCaption(inputPath, chyronText, outputPath) {
  const safeText = chyronText.replace(/'/g, "\\'").replace(/:/g, '\\:');
  await exec('ffmpeg', [
    '-i', inputPath,
    '-vf', `drawbox=x=0:y=ih-90:w=iw:h=90:color=black@0.75:t=fill,drawtext=fontsize=28:fontcolor=white:x=30:y=h-62:text='${safeText}'`,
    '-codec:a', 'copy',
    '-y', outputPath,
  ]);
}

// Generate a 5-second blank test video to caption
console.log('Creating blank test video...');
await exec('ffmpeg', [
  '-f', 'lavfi', '-i', 'color=c=blue:size=1280x720:duration=5',
  '-c:v', 'libx264', '-y', 'test-blank.mp4'
]);
console.log('✓ test-blank.mp4 created');

const tests = [
  { input: 'test-blank.mp4', chyron: 'Alex Rivera  |  AI will create more jobs than it destroys', output: 'test-caption-1.mp4' },
  { input: 'test-blank.mp4', chyron: 'Jordan Chen  |  AI poses existential risks to the workforce', output: 'test-caption-2.mp4' },
];

for (const t of tests) {
  console.log(`Burning caption: "${t.chyron}"`);
  await burnCaption(t.input, t.chyron, t.output);
  console.log(`✓ Saved ${t.output}`);
}

console.log('\nOpen test-caption-1.mp4 and test-caption-2.mp4 to check the captions.');
