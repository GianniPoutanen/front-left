// Made-up events for showing the app to people.
import { wallClock } from './store.js';
import { templateById } from './templates.js';

const NAMES = ['Priya N', 'Tom Whelan', 'Aisha', 'Jules and co', 'Marco R', 'Bec', 'Wei Lin', 'Sione T', 'Grace O', 'Dev', 'Hana K', 'Lachie', 'Noor', 'Freya B', 'Ollie', 'Rosa M', 'Kit', 'Yusuf A', 'Edie', 'Sam P', 'Tariq', 'Mei', 'Callum D', 'Ines', 'Nadia', 'Big Pete', 'Thu', 'Angus', 'Leila', 'Zoe H'];
const SIZES = [2, 4, 1, 3, 2, 5, 2, 1, 6, 2, 3];
const TEAMS = ['Quiz Pro Quo', 'Les Quizerables', 'Table Nine', 'The Know-It-Alls', 'Agatha Quiztie', 'Four Guesses', 'Just Here For Chips', 'Trivia Newton John'];
const FOOD = ['1 vegetarian', 'Gluten free', '', '2 vegan', '', '', 'Nut allergy'];
const DAY = 86_400_000;
/** Who you are on the guest side. */
export const GUEST = 'Casey';

/** open gets a clock and gives back an empty store. */
export function fillDemo(open, now = () => new Date()) {
  let clock = new Date(now().getTime() - 60 * DAY);
  // The samples are made in the past, so that some have already started or finished.
  const store = open(() => clock ?? now());
  const me = store.newOrganiser();
  const casey = store.newPerson(GUEST);
  const caseyBooks = (event, size) => store.keepTicket(casey, store.book(event.slug, { name: GUEST, size, answers: {} }));
  let turn = 0;

  const on = (days, time) => `${wallClock(new Date(now().getTime() + days * DAY)).slice(0, 10)}T${time}`;
  /** Days until the next given weekday (0 is Sunday), at least `after` days away. */
  const next = (weekday, after) => after + ((weekday - new Date(now().getTime() + after * DAY).getDay() + 7) % 7);

  function add(template, { venue, sorted = 0, open = true, ...input }) {
    const { tasks, questions } = templateById(template);
    let event = store.createEvent(template, { questions, tasks, about: '', after_info: '', contact: '0491 570 006', ...input }, me);
    if (venue) store.saveVenue(event, venue);
    store.venueOf(event).tasks.slice(0, sorted).forEach((t) => store.setTask(event, t.id, true));
    if (open) store.setOpen(event, true);
    return store.eventBySlug(event.slug);
  }

  function fill(event, ticket, target, answer = () => '') {
    for (let left = target, i = 0; left > 0; i++, turn++) {
      const size = Math.min(left, SIZES[turn % SIZES.length]);
      const answers = Object.fromEntries(event.questions.map((q) => [q.id, answer(q, i)]));
      store.book(event.slug, { name: NAMES[turn % NAMES.length], size, ticket: event.tickets[ticket].id, answers });
      left -= size;
    }
  }

  const hall = { person: 'Dana, hall manager', reach: '0491 570 156', notes: 'Key safe is left of the side door. Set the alarm on the way out.', get_in: '16:00', out_by: '23:59' };
  const parking = 'Parking: Free in the street behind after 6 pm\nAccess: Step-free from the side gate';

  const fair = add('free', { title: 'Zine and record fair', place: 'Green Street Hall', capacity: '80', questions: [], sorted: 5,
    tickets: [{ name: '', times: [{ start: on(-21, '11:00'), end: '15:00' }] }] });
  fill(fair, 0, 70);
  caseyBooks(fair, 1);

  add('class', { title: 'Beginner pottery', place: 'Studio 3, Mill Lane', capacity: '10', open: false, contact: '', about: 'Two evenings, from first lump to glazed bowl. Clay and aprons are included.',
    venue: { person: 'Mill Lane Studios', reach: 'hello@example.com', notes: '', get_in: '17:30', out_by: '20:30' },
    tickets: [{ name: '', times: [{ start: on(next(2, 16), '18:30'), end: '21:00' }, { start: on(next(2, 16) + 7, '18:30'), end: '21:00' }] }] });

  // The afternoon can't quite fit everyone, which the timeline points out.
  const day = add('free', { title: 'Community open day', place: 'Green Street Hall', capacity: '100', sorted: 1, about: `Craft in the morning, music in the afternoon.\n${parking}`, venue: { ...hall, get_in: '08:00', out_by: '18:00' },
    tickets: [{ name: 'All day', places: '60', times: [{ start: on(next(0, 11), '10:00'), end: '16:00' }] },
      { name: 'Morning craft', places: '30', times: [{ start: on(next(0, 11), '10:00'), end: '12:00' }] },
      { name: 'Afternoon music', places: '50', times: [{ start: on(next(0, 11), '13:00'), end: '16:00' }] }] });
  const kids = (q, i) => String([2, 0, 1, 3][i % 4]);
  fill(day, 0, 34, kids); fill(day, 1, 22, kids); fill(day, 2, 17, kids);

  const quiz = add('trivia', { title: 'Trivia at the Bowlo', place: 'Riverside Bowls Club', capacity: '48', sorted: 3, about: 'Six rounds and a meat tray. Come with a team or join one on the night.',
    questions: [{ text: 'Team name', door: true }, { text: 'Any dietary needs in your group?' }], after_info: 'Getting in: Use the door by the greens',
    tickets: [{ name: '', times: [{ start: on(next(4, 3), '19:00'), end: '21:30' }] }] });
  fill(quiz, 0, 45, (q, i) => (q.door ? TEAMS : FOOD)[i % (q.door ? TEAMS : FOOD).length]);

  const gig = add('blank', { title: 'Loose Cables + Paper Moths', place: 'Green Street Hall', capacity: '120', sorted: 2, about: `Doors at 7. First band at 8, home by 11.\n${parking}\nAges: All ages, under 16s with an adult`, venue: hall,
    after_info: 'Full address: 12 Green Street\nGetting in: Side gate, then follow the noise',
    tickets: [{ name: 'Floor', places: '90', times: [{ start: on(next(5, 5), '19:00'), end: '23:00' }] }, { name: 'Balcony seats', places: '30', times: [{ start: on(next(5, 5), '19:00'), end: '23:00' }] }] });
  fill(gig, 0, 63); fill(gig, 1, 26);
  store.addTask(gig, 'Ask the neighbours about the noise');
  store.savePlace(gig, me);

  // Always under way, so the door list has people to let in.
  const began = new Date(Math.floor(now().getTime() / 900_000) * 900_000 - 1_800_000);
  const mic = add('blank', { title: 'Open mic', place: 'The Back Room', capacity: '40', sorted: 5, about: 'Five minutes each. Sign up at the door.',
    tickets: [{ name: '', times: [{ start: wallClock(began), end: wallClock(new Date(began.getTime() + 4 * 3_600_000)).slice(11) }] }] });
  fill(mic, 0, 29);
  caseyBooks(mic, 2);
  store.doorList(mic).guests.filter((g) => g.name !== GUEST).forEach((g, i) => { if (i % 3 !== 2) store.setArrived(mic, g.id, g.time, i % 5 === 1 ? 1 : g.size); });

  clock = null;
  return store;
}
