import type { RecipeDto } from './types';

export interface TreeNode {
  name: string;
  /** Full path ("dinner/quick" or "dinner/quick/meatloaf"). */
  path: string;
  children: TreeNode[];
  /** True for recipe leaves. */
  leaf: boolean;
}

/** Build the category tree; sibling order follows first appearance in `recipes`. */
export function buildTree(recipes: RecipeDto[]): TreeNode[] {
  const root: TreeNode = { name: '.', path: '', children: [], leaf: false };
  const folders = new Map([['', root]]);

  function folder(path: string): TreeNode {
    let node = folders.get(path);
    if (!node) {
      const slash = path.lastIndexOf('/');
      node = { name: path.slice(slash + 1), path, children: [], leaf: false };
      folders.set(path, node);
      folder(path.slice(0, Math.max(slash, 0))).children.push(node);
    }
    return node;
  }

  // `path` is always category + slug, and one string is much cheaper to read than the array.
  for (const { path } of recipes) {
    const slash = path.lastIndexOf('/');
    const leaf = { name: path.slice(slash + 1), path, children: [], leaf: true };
    folder(path.slice(0, slash)).children.push(leaf);
  }
  return root.children;
}

export interface TreeLine {
  /** Unique in the tree. Folders end in "/", so a recipe and a folder never share a key. */
  key: string;
  /** Indent + branch characters, e.g. "│   ├── ". */
  prefix: string;
  name: string;
  /** Present for recipe leaves. */
  href?: string;
}

/** Flatten like `tree`: ├── │   └── with 4-char indents. */
export function treeLines(nodes: TreeNode[], indent = '', out: TreeLine[] = []): TreeLine[] {
  nodes.forEach((n, i) => {
    const last = i === nodes.length - 1;
    const prefix = indent + (last ? '└── ' : '├── ');
    if (n.leaf) {
      out.push({ key: n.path, prefix, name: `${n.name}.html`, href: `/routes/${n.path}` });
    } else {
      out.push({ key: `${n.path}/`, prefix, name: n.name });
      treeLines(n.children, indent + (last ? '    ' : '│   '), out);
    }
  });
  return out;
}
