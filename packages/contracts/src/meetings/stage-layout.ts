/** Height of a tile's name strip. The layout reserves it under each 16:9 video. */
export const meetingLabelHeight = 32;

export function videoHeight(width: number) {
  return (width * 9) / 16;
}

export function videoWidth(height: number) {
  return (height * 16) / 9;
}

/**
 * The meeting grid: the column count that gives each 16:9 tile, plus its name strip, the most
 * width inside the stage. `width` and `height` are the grid's own size.
 */
export function meetingGridLayout(
  count: number,
  bounds: { width: number; height: number; gap: number },
) {
  let layout = { columns: 1, width: 0, height: 0, tileWidth: 0 };
  for (let columns = 1; columns <= count; columns++) {
    const rows = Math.ceil(count / columns);
    const tileWidth = Math.max(
      0,
      Math.min(
        (bounds.width - bounds.gap * (columns - 1)) / columns,
        videoWidth((bounds.height - bounds.gap * (rows - 1)) / rows - meetingLabelHeight),
      ),
    );
    if (tileWidth > layout.tileWidth)
      layout = {
        columns,
        tileWidth,
        width: tileWidth * columns + bounds.gap * (columns - 1),
        height: (videoHeight(tileWidth) + meetingLabelHeight) * rows + bounds.gap * (rows - 1),
      };
  }
  return layout;
}

/** The filmstrip under a staged video: a quarter of the stage, at most 128 high. */
export function meetingFilmstrip(stageHeight: number) {
  const height = Math.min(stageHeight / 4, 128);
  return { height, tileWidth: videoWidth(Math.max(0, height - meetingLabelHeight)) };
}
