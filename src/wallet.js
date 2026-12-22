// Makes "Add to Google Wallet" links. Google gets nothing until someone presses one.
import { createHash, createPrivateKey, sign } from 'node:crypto';
import { summary } from '../public/schedule.js';
import { templateById } from './templates.js';

/** Google says links longer than this may not work. */
const LONGEST = 1800;
const encode = (value) => Buffer.from(JSON.stringify(value)).toString('base64url');
const short = (text, max) => (text.length > max ? `${text.slice(0, max - 1).trimEnd()}…` : text);
const words = (value) => ({ defaultValue: { language: 'en', value } });
const mark = (...parts) => createHash('sha256').update(JSON.stringify(parts)).digest('base64url').slice(0, 22);

/** What goes on the pass. The guest's email, phone number and answers are never part of it. */
export function passDetails(booking) {
  const { event, ticket } = booking;
  const times = ticket?.times ?? [];
  return {
    title: event.title,
    ticket: ticket?.name && ticket.name !== event.title ? ticket.name : '',
    when: summary(times.length ? times : event.loads),
    place: event.place,
    name: booking.name,
    people: `${booking.size} ${booking.size === 1 ? 'person' : 'people'}`,
  };
}

/**
 * issuer is the number Google gives an issuer account. email and key belong to a service account that may act for it.
 */
export function createWallet({ issuer, email, key }) {
  if (!/^\d+$/.test(issuer ?? '') || !email) throw new Error('Google Wallet needs an issuer number and a service account.');
  const secret = createPrivateKey(key);

  function token(booking, url, max) {
    const { event, ticket } = booking;
    const pass = passDetails(booking);
    const times = [...(ticket?.times ?? [])].sort((a, b) => (a.start < b.start ? -1 : 1));
    const last = times.at(-1);
    const about = {
      eventName: words(short(pass.title, max)),
      issuerName: 'Front Left',
      reviewStatus: 'UNDER_REVIEW',
      hexBackgroundColor: templateById(event.template)?.colour,
      venue: { name: words(short(pass.place, max)), address: words(short(pass.place, max)) },
      // Times are the venue's own clock, which is how Google reads them without an offset.
      ...(times.length && { dateTime: { start: `${times[0].start}:00`, ...(!last.open && { end: `${last.end}:00` }) } }),
    };
    // A saved class can't be changed by a link, so new details get a new id. Ids give away no ticket links.
    const classId = `${issuer}.${mark(event.slug, about)}`;
    const claims = {
      iss: email, aud: 'google', typ: 'savetowallet', iat: Math.floor(Date.now() / 1000),
      payload: {
        eventTicketClasses: [{ id: classId, ...about }],
        eventTicketObjects: [{
          id: `${issuer}.${mark(booking.token, booking.size, classId)}`, classId, state: 'ACTIVE',
          ticketHolderName: short(pass.name, max),
          ...(pass.ticket && { ticketType: words(short(pass.ticket, max)) }),
          textModulesData: [{ id: 'size', header: 'How many', body: pass.people }],
          ...(url && { linksModuleData: { uris: [{ uri: url, description: 'Your ticket' }] } }),
        }],
      },
    };
    const body = `${encode({ alg: 'RS256', typ: 'JWT' })}.${encode(claims)}`;
    return `${body}.${sign('RSA-SHA256', Buffer.from(body), secret).toString('base64url')}`;
  }

  return {
    /** url is only given when nobody else could use it to open the ticket. */
    link(booking, url) {
      let made;
      for (const [max, to] of [[120, url], [60, url], [30, url], [60, ''], [24, ''], [12, '']]) {
        made = token(booking, to, max);
        if (made.length <= LONGEST) break;
      }
      return `https://pay.google.com/gp/v/save/${made}`;
    },
  };
}
