// Voice personas the user can pick in Settings. `voice` is an edge-tts neural voice.
export const personas = [
  { id: "meera", name: "Meera", gender: "female", voice: "en-IN-NeerjaNeural", blurb: "Warm, calm and reassuring" },
  { id: "arjun", name: "Arjun", gender: "male", voice: "en-IN-PrabhatNeural", blurb: "Steady, friendly and grounded" },
];
export const getPersona = (id) => personas.find((p) => p.id === id) ?? personas[0];
export const publicPersonas = personas.map(({ voice, ...p }) => p);
