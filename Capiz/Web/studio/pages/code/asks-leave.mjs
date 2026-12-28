// Capiz › Code: a card that was answered goes away softly. The page itself goes on at once; only a picture of the card fades where it stood.

import { EASE } from './motion.mjs';

/** Where the card stands now, and which part of it is in sight. */
export function placeOf(card) {
  const talk = card.closest('.hs-code-talk');
  if (!talk || !card.getClientRects().length) return null;
  const [from, at, seen] = [card, talk, card.closest('.hs-code-thread') ?? talk].map((el) => el.getBoundingClientRect());
  return {
    talk, left: from.left - at.left, top: from.top - at.top, width: from.width, height: from.height,
    clip: `inset(${Math.max(0, seen.top - from.top)}px 0 ${Math.max(0, from.bottom - seen.bottom)}px)`,
  };
}

/** `place`: from placeOf(), taken while the card was still in sight. */
export function leave(card, place, parts) {
  if (parts.still || document.hidden || !place?.talk.isConnected) return;
  const picture = card.cloneNode(true);
  for (const el of [picture, ...picture.querySelectorAll('[id]')]) el.removeAttribute('id');
  picture.inert = true;
  picture.setAttribute('aria-hidden', 'true');
  picture.classList.add('hs-code-ask-leaving');
  for (const side of ['left', 'top', 'width', 'height']) picture.style[side] = `${place[side]}px`;
  picture.style.clipPath = place.clip;
  place.talk.append(picture);
  picture.animate([{ opacity: 1, transform: 'none' }, { opacity: 0, transform: 'translateY(-6px) scale(0.985)' }], { duration: 220, easing: EASE, fill: 'forwards' })
    .finished.catch(() => {}).then(() => picture.remove());
}
