// Voice personas the user can pick in Settings. `voice` is an edge-tts neural voice.
// The hi-IN voices speak Hinglish and English in one consistent Indian accent.
// Alternatives: en-IN-NeerjaNeural (female), en-IN-PrabhatNeural (male).
export const personas = [
  { id: "meera", name: "Meera", gender: "female", voice: "hi-IN-SwaraNeural", blurb: "Warm, calm and reassuring" },
  { id: "arjun", name: "Arjun", gender: "male", voice: "hi-IN-MadhurNeural", blurb: "Steady, friendly and grounded" },
];
export const getPersona = (id) => personas.find((p) => p.id === id) ?? personas[0];
export const publicPersonas = personas.map(({ voice, ...p }) => p);

/** Small per-sentence changes in pace and pitch, so replies don't sound flat and evenly read out. */
export function delivery(text) {
  const t = text.trim();
  if (/\?["')\]]*$/.test(t)) return { rate: "-5%", pitch: "+3Hz" }; // question: a little lift
  if (/(\.{2,}|…)$/.test(t) || t.split(/\s+/).length <= 4) return { rate: "-14%", pitch: "-2Hz" }; // "Hmm... samajh sakti hoon."
  return { rate: "-7%", pitch: "+0Hz" };
}
