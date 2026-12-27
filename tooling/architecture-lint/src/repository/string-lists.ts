interface StringList {
  line: number;
  values: string[];
}

/**
 * Runs of string literals joined by `,` or `|`: array items, union members and argument lists.
 * Comments and template literals end a run.
 */
export function stringLists(source: string): StringList[] {
  const lists: StringList[] = [];
  let list: StringList | undefined;
  let joined = false;
  let line = 1;
  const end = () => {
    if (list && list.values.length > 1) lists.push(list);
    list = undefined;
    joined = false;
  };
  for (let index = 0; index < source.length;) {
    const char = source[index]!;
    if (char === "\n") line++;
    if (/\s/.test(char)) {
      index++;
      continue;
    }
    if (source.startsWith("//", index)) {
      end();
      index = source.indexOf("\n", index);
      if (index < 0) break;
      continue;
    }
    if (source.startsWith("/*", index)) {
      end();
      const close = source.indexOf("*/", index + 2);
      if (close < 0) break;
      line += source.slice(index, close).split("\n").length - 1;
      index = close + 2;
      continue;
    }
    if (char === '"' || char === "'") {
      let value = "";
      let cursor = index + 1;
      while (cursor < source.length && source[cursor] !== char) {
        if (source[cursor] === "\\") cursor++;
        value += source[cursor++];
      }
      if (list && joined) list.values.push(value);
      else {
        end();
        list = { line, values: [value] };
      }
      joined = false;
      index = cursor + 1;
      continue;
    }
    if ((char === "," || char === "|") && list && !joined) {
      joined = true;
      index++;
      continue;
    }
    end();
    if (char === "`") {
      let cursor = index + 1;
      while (cursor < source.length && source[cursor] !== "`") {
        if (source[cursor] === "\n") line++;
        cursor += source[cursor] === "\\" ? 2 : 1;
      }
      index = cursor + 1;
      continue;
    }
    index++;
  }
  end();
  return lists;
}
