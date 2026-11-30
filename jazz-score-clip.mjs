// SPDX-License-Identifier: GPL-3.0-only
export const JAZZ_SCORE_FORMAT = 'doodle-jazz-score-v1';

// The recorder starts and stops at chord boundaries, which can fall inside a bar.
// Retain the original meter and save only the notes and chords within the clip.
export function captureJazzScore(history, startFrame, endFrame, sampleRate) {
  const measures = history.filter(bar => bar.endFrame > startFrame && bar.frame < endFrame)
    .map(({ frame, endFrame: barEnd, ...bar }) => {
      const framesPerBeat = sampleRate * 60 / bar.tempo;
      const start = Math.max(startFrame, frame), end = Math.min(endFrame, barEnd);
      const firstBeat = Math.round((start - frame) / framesPerBeat);
      const endBeat = Math.round((end - frame) / framesPerBeat);
      const inside = ({ beat }) => beat >= firstBeat && beat < endBeat;
      return {
        ...bar, firstBeat, endBeat,
        barSeconds: (frame - startFrame) / sampleRate,
        startSeconds: (start - startFrame) / sampleRate,
        endSeconds: (end - startFrame) / sampleRate,
        chords: bar.chords.filter(inside),
        scoreNotes: bar.scoreNotes.filter(inside).map(note => {
          const beat = Math.min(note.beat, endBeat - .25);
          return { ...note, beat, length: Math.min(note.length, endBeat - beat) };
        })
      };
    });
  return { format: JAZZ_SCORE_FORMAT, durationSeconds: (endFrame - startFrame) / sampleRate, measures };
}

export function scorePosition(score, seconds) {
  const bar = score.measures.findLast(measure => measure.startSeconds <= seconds);
  if (!bar || seconds >= bar.endSeconds) return null;
  const beat = Math.floor((seconds - bar.barSeconds) * bar.tempo / 60);
  return { bar: bar.barIndex, beat: Math.max(bar.firstBeat, Math.min(bar.endBeat - 1, beat)) };
}
