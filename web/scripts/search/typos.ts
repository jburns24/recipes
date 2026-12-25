import { pick, shuffle, type Random } from './random.js';

const ROWS = ['qwertyuiop', 'asdfghjkl', 'zxcvbnm'];

function neighbours(letter: string): string[] {
  const y = ROWS.findIndex((row) => row.includes(letter));
  if (y < 0) return [letter];
  const x = ROWS[y]!.indexOf(letter);
  const [above = '', row = '', below = ''] = [ROWS[y - 1], ROWS[y], ROWS[y + 1]];
  return [row[x - 1], row[x + 1], above[x], above[x + 1], below[x - 1], below[x]].filter(
    (key) => key !== undefined,
  );
}

/** Spelling by ear. `a=b` works both ways, `a>b` only as written. */
const SOUNDS =
  `ph>f f>ph ck=k c=k c=s s=z sc>s ch=sh tch>ch qu>kw g=j dg>g ough>o ough>uff ou=ow au=o oa=o ea=ee
  ea=e ie=ei ie=y ey=y ai=a ai=ay ee=i ee=ie oo=u ue=oo e=i a=e o=u er=or er=ar er=re le=el tion>shun
  x>ks x>cks kh>k gh>g rh>r wh=w y=i ll=l tt=t ss=s mb>m kn>n que>k aine>ane`
    .split(/\s+/)
    .flatMap((rule): [string, string][] => {
      const [a = '', b = ''] = rule.split(/[=>]/);
      return rule.includes('=')
        ? [
            [a, b],
            [b, a],
          ]
        : [[a, b]];
    });

function respell(word: string, [from, to]: [string, string], start: number): string {
  const at = word.indexOf(from, start);
  return at < 0 ? word : word.slice(0, at) + to + word.slice(at + from.length);
}

/** The word with one sound spelled another way, if it has one that can be. */
export function byEar(r: Random, word: string): string {
  for (const sound of shuffle(r, SOUNDS)) {
    const heard = respell(word, sound, r() < 0.8 ? 1 : 0);
    if (heard !== word) return heard;
  }
  return word;
}

/** The word with one slip of a common sort. The first letter is hit less often than the others. */
export function slip(r: Random, word: string): string {
  for (;;) {
    const sort = r();
    let i = Math.floor(r() * word.length);
    if (!i && r() < 0.5) i = 1;
    const letter = word[i]!;
    const [head, tail] = [word.slice(0, i), word.slice(i + 1)];
    let out = word;
    if (sort < 0.2) out = head + tail;
    else if (sort < 0.27) out = word.replace(/(.)\1/, '$1');
    else if (sort < 0.36) out = head + letter + letter + tail;
    else if (sort < 0.44) out = head + pick(r, neighbours(letter)) + letter + tail;
    else if (sort < 0.59) out = head + (tail[0] ?? '') + letter + tail.slice(1);
    else if (sort < 0.7) out = head + pick(r, neighbours(letter)) + tail;
    else if (sort < 0.82) {
      if ('aeiou'.includes(letter)) out = head + pick(r, [...'aeiou']) + tail;
    } else if (sort < 0.86) out = head + pick(r, [...ROWS.join('')]) + tail;
    else out = respell(word, pick(r, SOUNDS), i);
    if (out !== word && out.length > 2) return out;
  }
}
