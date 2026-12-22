// Locks contact details before they are stored, so a stolen copy of the database does not give them away.
import { createCipheriv, createDecipheriv, createHmac, hkdfSync, randomBytes } from 'node:crypto';

export const newKey = () => randomBytes(32);

/** about says whose details these are. Moving locked text to another person's row makes it unreadable. */
export function createSeal(key) {
  if (key?.length !== 32) throw new Error('The key for contact details has to be 32 bytes.');
  const marks = Buffer.from(hkdfSync('sha256', key, '', 'front-left email lookup', 32));
  return {
    /** The same text always gives the same mark, so an email can be looked up without storing it readably. */
    mark: (text) => createHmac('sha256', marks).update(text).digest('base64url'),
    lock(text, about) {
      const iv = randomBytes(12);
      const cipher = createCipheriv('aes-256-gcm', key, iv);
      cipher.setAAD(Buffer.from(about));
      const locked = Buffer.concat([cipher.update(text, 'utf8'), cipher.final()]);
      return `v1.${Buffer.concat([iv, cipher.getAuthTag(), locked]).toString('base64url')}`;
    },
    open(sealed, about) {
      const bytes = Buffer.from(sealed.slice(3), 'base64url');
      const cipher = createDecipheriv('aes-256-gcm', key, bytes.subarray(0, 12), { authTagLength: 16 });
      cipher.setAAD(Buffer.from(about));
      cipher.setAuthTag(bytes.subarray(12, 28));
      return cipher.update(bytes.subarray(28), undefined, 'utf8') + cipher.final('utf8');
    },
  };
}

/** Enough to recognise your own, and not enough for anyone else to use. */
export const maskEmail = (email) => email.replace(/^(.).*@/, '$1•••@');
export const maskPhone = (phone) => `••• ${phone.slice(-3)}`;
