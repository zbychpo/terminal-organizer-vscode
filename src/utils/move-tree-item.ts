// Moves a session, split-terminal group or terminal to where it was dropped in
// the tree. Dropped on an item of its own kind it takes that item's place.

export type MovableItem = {
  kind: "session" | "group" | "terminal";
  sessionId: string;
  terminalArrayIndex?: number;
  label: string;
};

export var toMovableItem = (treeItem): MovableItem | undefined => {
  const kind = { "session-context": "session", "terminal-array-context": "group", "terminal-context": "terminal" }[treeItem?.contextValue] as MovableItem["kind"] | undefined;
  return kind && treeItem.sessionId
    ? { kind, sessionId: treeItem.sessionId, terminalArrayIndex: treeItem.terminalArrayIndex, label: `${treeItem.label}` }
    : undefined;
};

// The array holding the item and its position there, or undefined when the
// configuration changed since the tree was drawn.
var locate = (sessions: Record<string, any[]>, { kind, sessionId, terminalArrayIndex = -1, label }: MovableItem) => {
  const session = sessions[sessionId];
  const item = session?.[terminalArrayIndex];
  const hasLabel = (terminal) => (terminal?.name ?? "(empty)") === label;
  if (kind === "group") {
    return Array.isArray(item) && `[${item.map((t) => t.name).join(", ")}]` === label ? { list: session, index: terminalArrayIndex } : undefined;
  }
  if (Array.isArray(item)) {
    const index = item.findIndex(hasLabel);
    return index === -1 ? undefined : { list: item, index };
  }
  return item && hasLabel(item) ? { list: session, index: terminalArrayIndex } : undefined;
};

var moveSession = (sessions: Record<string, any[]>, from: string, to: string) => {
  const names = Object.keys(sessions);
  const target = names.indexOf(to);
  if (from === to || target === -1 || !names.includes(from)) {
    return undefined;
  }
  names.splice(names.indexOf(from), 1);
  names.splice(target, 0, from);
  return Object.fromEntries(names.map((name) => [name, sessions[name]]));
};

// Returns the new sessions, or undefined when there's nothing to change.
// - on a session: to its end, as a separate item (also out of a group),
// - a terminal on a group: to the end of the group,
// - a terminal on a terminal in a group: into the group, in its place,
// - a group on a terminal in another group: in that group's place.
export var moveTreeItem = (original: Record<string, any[]>, source: MovableItem, target: MovableItem): Record<string, any[]> | undefined => {
  if (source.kind === "session") {
    return moveSession(original, source.sessionId, target.sessionId);
  }
  const sessions = Object.fromEntries(
    Object.entries(original).map(([name, session]) => [name, (session || []).map((item) => (Array.isArray(item) ? [...item] : item))])
  );
  const from = locate(sessions, source);
  if (!from || !sessions[target.sessionId]) {
    return undefined;
  }
  let list = sessions[target.sessionId];
  let index = list.length;
  if (target.kind !== "session") {
    const to = locate(sessions, target);
    if (!to) {
      return undefined;
    }
    if (source.kind === "group") {
      index = target.terminalArrayIndex!;
    } else if (target.kind === "group") {
      list = list[target.terminalArrayIndex!];
      index = list.length;
    } else {
      ({ list, index } = to);
    }
  }
  if (list === from.list && index === from.index) {
    return undefined;
  }
  const [moved] = from.list.splice(from.index, 1);
  list.splice(index, 0, moved);
  // A group left with one terminal becomes a regular terminal.
  const session = sessions[source.sessionId];
  const groupIndex = session.indexOf(from.list);
  if (groupIndex !== -1 && from.list !== list && from.list.length <= 1) {
    session.splice(groupIndex, 1, ...from.list);
  }
  return JSON.stringify(sessions) === JSON.stringify(original) ? undefined : sessions;
};
