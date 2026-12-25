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

  it('still lists other titles when the last word may be a filler or may not', () => {
    const list = createSearch(['Tuna Bake', 'Tuna and Dill', 'Tuna Wraps', 'Plain Wraps']);
    for (const typed of ['tuna w', 'tuna wi', 'tuna an']) {
      expect([...list(typed).hits].sort()).toEqual([0, 1, 2]);
    }
    expect(list('tuna w').hits[0]).toBe(2);
    expect(list('tuna wr').hits).toEqual([2]);
  });

  it.each(['# recipe', 'easy #', 'best # recipes', 'homemade #', '# for dinner', '# rec'])(
    'does not need the extra words in "%s"',
    (query) => {
      const typed = (food: string) => query.replace('#', food);
      expect(found(typed('chicken vegetables'))).toEqual([
        'One Pot Chicken and Vegetables Skillet',
      ]);
      expect(found(typed('chocolat scones'))).toEqual(['Chocolate Chip Scones']);
      expect(found(typed('fried rice'))).toEqual([]);
      expect(found(typed('chocolate mousse'))).toEqual([]);
    },
  );

  it('counts extra words that a title has', () => {
    const list = createSearch(['Pickles', 'Homemade Pickles', 'Easy Bread']);
    expect(list('homemade pickles').hits).toEqual([1]);
    expect(list('homemade pickles recipe').hits).toEqual([1]);
    expect(list('easy').hits).toEqual([2]);
    expect(list('easy recipes').hits).toEqual([2]);
    expect(list('easy pickles').hits).toEqual([0, 1]);
  });

  it('lists the common spelling after a rare one', () => {
    const soups = Array.from({ length: 12 }, (_, i) => `Broccoli Soup ${i}`);
    const breads = Array.from({ length: 12 }, (_, i) => `Butter Bread ${i}`);
    const list = createSearch([...soups, ...breads, 'Brocolli Bake', 'Batter Mix']);
    expect(list('brocolli').hits).toEqual([24, ...soups.keys()]);
    expect(list('broccoli').hits).toEqual([...soups.keys()]);
    expect(list('batter').hits).toEqual([25]);
  });

  it('knows neighbouring keys only for letters that are on the keyboard', () => {
    // Three wrong letters in seven are too many, unless they count as close ones.
    const list = createSearch(['Пирожки', 'Борщ']);
    expect(list('пzzzжки').hits).toEqual([]);
    expect(list('пqpqжки').hits).toEqual([]);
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

describe('tags', () => {
  const MENU: [string, string[]][] = [
    ['Tom Kha Gai', ['thai', 'soup', 'chicken', 'dinner', 'quick']],
    ["Sym's Meatloaf", ['beef', 'dinner', 'comfort-food', 'american']],
    ['Chicken and Broccoli', ['dinner', 'quick', 'american']],
    ['Pretzel Stuffing', ['thanksgiving', 'side-dish', 'american']],
    ['Chocolate Chip Scones', ['breakfast']],
    ['Tomato Pie', []],
  ];
  const byTag = createSearch(
    MENU.map(([title]) => title),
    undefined,
    MENU.map(([, tags]) => tags),
  );
  const listed = (query: string) => byTag(query).hits;

  it.each([
    ['soup', [0]],
    ['soups', [0]],
    ['dinners', [0, 1, 2]],
    ['thai soup', [0]],
    ['thai food', [0]],
    ['side dishes', [3]],
    ['thanksgiving recipes', [3]],
    ['easy dinner', [0, 1, 2]],
    ['quick dinner', [0, 2]],
    ['american food', [1, 2, 3]],
    ['comfort food', [1]],
    ['thanksgivng', [3]],
    ['diner', [0, 1, 2]],
    ['mexican', []],
    ['thai stuffing', []],
  ])('"%s" finds %j', (query, expected) => {
    expect([...listed(query)].sort()).toEqual(expected);
  });

  it('puts words in a title before the same words in a tag', () => {
    expect(listed('chicken')).toEqual([2, 0]);
  });

  it('lists titles with the singular only when nothing has the plural', () => {
    expect(listed('pies')).toEqual([5]);
    const chips = createSearch(['Chocolate Chip Scones', 'Pickle Chips']);
    expect(chips('chips').hits).toEqual([1]);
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
