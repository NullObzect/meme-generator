// HTML-in-Canvas API (Chrome/Edge 157+). Not in lib.dom yet.
// https://developer.chrome.com/docs/web-platform/html-in-canvas
import "react";

declare module "react" {
	interface HTMLAttributes<T> {
		drawable?: "";
	}
}

declare global {
	interface CanvasRenderingContext2D {
		drawElementImage(el: Element, dx: number, dy: number): void;
		drawElementImage(
			el: Element,
			dx: number,
			dy: number,
			dw: number,
			dh: number,
		): void;
	}
	interface HTMLCanvasElement {
		readonly content?: string;
		requestPaint?(): void;
	}
	interface HTMLElementEventMap {
		paint: Event;
	}
}
