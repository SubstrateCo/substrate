import "@/components/test-support";
import { cleanup, fireEvent, render } from "@testing-library/react";
import { afterEach, expect, test } from "bun:test";

const { useImageSwipe } = await import("./use-image-swipe");

afterEach(cleanup);

function gallery(zoom = 1) {
  let position = 1;
  function Stage() {
    const handlers = useImageSwipe({
      zoom,
      count: 3,
      onNext: () => position++,
      onPrevious: () => position--,
      onClose: () => {
        position = -1;
      },
    });
    return <div {...handlers}>Photo</div>;
  }
  const stage = render(<Stage />).getByText("Photo");
  function touch(type: string, x: number, y: number, id = 1) {
    fireEvent(
      stage,
      new PointerEvent(type, {
        bubbles: true,
        pointerId: id,
        pointerType: "touch",
        isPrimary: id === 1,
        clientX: x,
        clientY: y,
      }),
    );
  }
  return { touch, position: () => position };
}

test("a second finger cancels an armed gallery swipe before a pinch", () => {
  const { touch, position } = gallery();
  touch("pointerdown", 200, 200);
  touch("pointermove", 100, 200);
  touch("pointerdown", 240, 200, 2);
  touch("pointerup", 60, 200);
  touch("pointerup", 240, 340, 2);
  expect(position()).toBe(1);
  touch("pointerdown", 200, 200);
  touch("pointermove", 100, 200);
  touch("pointerup", 60, 200);
  expect(position()).toBe(2);
});

test("panning a zoomed image cannot leave the photo or dismiss the viewer", () => {
  const { touch, position } = gallery(2);
  touch("pointerdown", 100, 200);
  touch("pointermove", 200, 200);
  touch("pointerup", 240, 200);
  touch("pointerdown", 100, 200);
  touch("pointermove", 100, 300);
  touch("pointerup", 100, 340);
  expect(position()).toBe(1);
});
