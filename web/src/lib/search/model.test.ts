import { describe, expect, it } from 'vitest';
import { createSearch, isSearchable, tokenize } from './model';

const TITLES = [
  'Chocolate Chip Scones',
  'Play Dough',
  'Chicken and Broccoli with Dill Sauce',
  "Sym's Meatloaf",
  'One Pot Chicken and Vegetables Skillet',
  'Rice and Meat Casserole',
  'Butterbeer',
  'Beer Cheese Dip',
  'Dried Beef Cream Cheese Log',
  '7 Layer Dip',
  '15-Minute Ramen',
  'Борщ с говядиной',
  '김치 볶음밥',
  'Jalapeño Poppers',
];
const search = createSearch(TITLES);
const found = (query: string) => search(query).hits.map((t) => TITLES[t]);

describe('createSearch', () => {
  it('lists every title with the words typed, finished or not', () => {
    expect(found('chic')).toEqual([
      'Chicken and Broccoli with Dill Sauce',
      'One Pot Chicken and Vegetables Skillet',
    ]);
    expect(found('sauce chicken')).toEqual(['Chicken and Broccoli with Dill Sauce']);
    expect(found('cheese')).toEqual(['Beer Cheese Dip', 'Dried Beef Cream Cheese Log']);
  });

  it('does not lose the results while a filler word is typed', () => {
    for (const typed of [
      'broccoli',
      'broccoli w',
      'broccoli wit',
      'broccoli with',
      'broccoli with d',
    ])
      expect(found(typed)).toEqual(['Chicken and Broccoli with Dill Sauce']);
  });

  it('puts whole words before longer ones', () => {
    expect(found('butter')).toEqual(['Butterbeer']);
    expect(createSearch(['Butterbeer', 'Peanut Butter'])('butter').hits).toEqual([1, 0]);
  });

  it.each([
    ['choclate', 'Chocolate Chip Scones'],
    ['hcocolate', 'Chocolate Chip Scones'],
    ['vhocolate', 'Chocolate Chip Scones'],
    ['brocolli and dil', 'Chicken and Broccoli with Dill Sauce'],
    ['chikcen vegtables', 'One Pot Chicken and Vegetables Skillet'],
    ['cassarole', 'Rice and Meat Casserole'],
    ['jalapeno', 'Jalapeño Poppers'],
  ])('sees through the slip in "%s"', (typed, title) => {
    expect(found(typed)[0]).toBe(title);
  });

  it('joins and splits words', () => {
    expect(found('playdough')).toEqual(['Play Dough']);
    expect(found('meat loaf')).toEqual(["Sym's Meatloaf"]);
  });

  it.each([
    'fried rice',
    'beef stew',
    'chocolate cake',
    'cheesecake',
    'zebra',
    'asdf',
    'xylophone',
  ])('finds nothing for "%s", which is not here', (typed) => {
    expect(search(typed)).toEqual({ hits: [], guess: false });
  });

  it('keeps digits and other scripts', () => {
    expect(found('7 layer')).toEqual(['7 Layer Dip']);
    expect(found('8 layer')).toEqual([]);
    expect(found('15 minute')).toEqual(['15-Minute Ramen']);
    expect(found('борщ')).toEqual(['Борщ с говядиной']);
    expect(found('김치')).toEqual(['김치 볶음밥']);
  });

  it('gives the same order every time, by place in the list when all else is equal', () => {
    const same = createSearch(['Apple Pie', 'Apple Pie', 'Apple Pie']);
    expect(same('apple')).toEqual({ hits: [0, 1, 2], guess: false });
  });

  it('survives odd input', () => {
    const longest = 'chocolate '.repeat(1e5);
    for (const query of ['', '   ', '!!!', '🍕', '\ud83c', 'a'.repeat(1e6), longest, '__proto__']) {
      expect(() => search(query)).not.toThrow();
    }
    expect(createSearch([])('soup')).toEqual({ hits: [], guess: false });
    expect(createSearch(['', '!!!', longest, 'Soup'])('soup').hits).toEqual([3]);
  });
});

describe('helpers', () => {
  it('tokenizes titles', () => {
    expect(tokenize("Sym's Jalapeño & Sheet-Pan (AKA the Best) No. 2")).toEqual([
      'syms',
      'jalapeno',
      'sheet',
      'pan',
      'best',
      'no',
      '2',
    ]);
  });

  it('needs three letters', () => {
    expect(isSearchable('be')).toBe(false);
    expect(isSearchable('bee')).toBe(true);
  });
});
