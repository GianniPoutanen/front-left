// Ready-made events. Each one only fills in the form, and everything can be changed.
export const templates = [
  { id: 'trivia', name: 'Trivia night', hint: 'Teams and a team name', colour: '#ffd23f', title: 'Trivia night', capacity: 64, tasks: ['Microphone and speaker', 'Tables and chairs', 'Answer sheets and pens', 'Someone to keep score', 'Prizes'], questions: [{ text: 'Team name', door: true }], about: 'Come with a team, or join one on the night.',
    art: ['M15 88h90v16H15z', 'M28 88a32 32 0 0 1 64 0z', 'M57 18h6v26h-6z M20 36l6-5 15 18-6 5z M100 36l-6-5-15 18 6 5z'] },
  { id: 'class', name: 'Workshop', hint: 'A small group, hands on', colour: '#9fd3ff', title: 'Beginner workshop', capacity: 12, tasks: ['Tables and chairs', 'Materials for everyone', 'Enough power points', 'Sink or running water', 'First aid kit'], questions: [{ text: 'Have you done this before?' }], about: 'Everything you need is provided.',
    art: ['M42 30h36l-6 14c22 10 26 44 6 60H42c-20-16-16-50 6-60z', 'M29 68h62v10H29z', 'M14 104h92v9H14z'] },
  { id: 'free', name: 'Get-together', hint: 'Just know who is coming', colour: '#ffc49b', title: 'Street picnic', capacity: 50, tasks: ['Permission to use the space', 'Shade or wet weather cover', 'Bins', 'Toilets nearby', 'Tables and rugs'], questions: [{ text: 'How many kids are coming?' }], about: 'Bring a plate to share.',
    art: ['M4 20q56 36 112 0v5q-56 36-112 0z M20 84h80v8H20z', 'M14 30l22 10-16 24z M106 30l-22 10 16 24z M28 92h64l-6 20H34z', 'M46 43h28l-14 28z'] },
  { id: 'blank', name: 'Start from scratch', hint: 'Add your own name and details', colour: '#c9b6ff', title: '', capacity: 30, tasks: ['Keys, or someone to let you in', 'Tables and chairs', 'Sound', 'Lights and heating', 'Toilets'], questions: [], about: '',
    art: ['M14 36h92v18a8 8 0 0 0 0 16v18H14V70a8 8 0 0 0 0-16z', 'M76 42h4v8h-4z M76 58h4v8h-4z M76 74h4v8h-4z', 'M30 50h34v8H30z M30 66h22v8H30z'] },
];
// Suggestions for any event, on top of the ones its template starts with.
export const commonTasks = ['Keys, or someone to let you in', 'Wheelchair access', 'First aid kit', 'Bins', 'Helpers for packing down'];

// Tapping one starts a line such as "Parking: " for the organiser to finish.
export const beforePrompts = ['What to bring', 'Parking', 'Food and drink', 'Access', 'Ages', 'If it rains'];
export const afterPrompts = ['Full address', 'Getting in', 'Video link', 'On the day'];
// Lines about the place itself, so they are worth keeping for the next event there.
export const placeLabels = { about: ['Parking', 'Access'], after_info: ['Full address', 'Getting in'] };
// Ideas for the access list. People can write their own.
export const accessIdeas = ['Step-free entrance', 'Accessible toilet', 'Lift to every floor', 'Accessible parking', 'Hearing loop', 'Quiet space'];
// Every label shown in bold, including one older events may use.
export const infoLabels = [...beforePrompts, ...afterPrompts, 'Kids'];

// Only the team name goes to the door unless the organiser says so. The rest can be personal.
export const readyQuestions = [
  { label: 'Team name', text: 'Team name', door: true },
  { label: 'Dietary needs', text: 'Any dietary needs in your group?' },
  { label: 'Access needs', text: 'Anything we can do to help you get in or around?' },
  { label: 'Phone number', text: 'Phone number, in case plans change' },
];
export const templateById = (id) => templates.find((t) => t.id === id);
