export function supportsHtmlInCanvas() {
	if (typeof document === "undefined") return false;
	const c = document.createElement("canvas");
	c.setAttribute("content", "drawable");
	return c.content === "drawable";
}

/** Render a frame element to PNG at its CSS size. */
export async function renderFramePng(
	frameEl: HTMLElement,
	native = supportsHtmlInCanvas(),
): Promise<Blob> {
	const w = frameEl.offsetWidth;
	const h = frameEl.offsetHeight;
	const clone = frameEl.cloneNode(true) as HTMLElement;
	for (const n of clone.querySelectorAll("[contenteditable]"))
		n.removeAttribute("contenteditable");
	Object.assign(clone.style, { left: "0", top: "0", boxShadow: "none" });
	await document.fonts.ready;

	if (native) {
		try {
			return await viaHtmlInCanvas(clone, w, h);
		} catch (err) {
			console.warn("HTML-in-Canvas export failed, using DOM snapshot", err);
		}
	}
	return viaDomSnapshot(clone, w, h);
}

async function viaHtmlInCanvas(clone: HTMLElement, w: number, h: number) {
	const canvas = document.createElement("canvas");
	canvas.setAttribute("content", "drawable");
	canvas.width = w;
	canvas.height = h;
	// Must be in the document and rendered for paint events to fire; the board covers it.
	canvas.style.cssText = `position:fixed;left:0;top:0;width:${w}px;height:${h}px;z-index:-1;pointer-events:none`;
	clone.setAttribute("drawable", "");
	canvas.append(clone);
	document.body.append(canvas);
	try {
		await decodeImages(clone);
		const ctx = canvas.getContext("2d");
		if (!ctx) throw new Error("no 2d context");
		await new Promise<void>((resolve, reject) => {
			const timer = setTimeout(() => reject(new Error("paint timeout")), 3000);
			canvas.addEventListener(
				"paint",
				() => {
					clearTimeout(timer);
					ctx.drawElementImage(clone, 0, 0); // canvas is 1:1 with CSS px here, so natural size = w x h
					resolve();
				},
				{ once: true },
			);
			canvas.requestPaint?.();
		});
		return await new Promise<Blob>((resolve, reject) =>
			canvas.toBlob(
				(b) => (b ? resolve(b) : reject(new Error("toBlob failed"))),
				"image/png",
			),
		);
	} finally {
		canvas.remove();
	}
}

async function viaDomSnapshot(clone: HTMLElement, w: number, h: number) {
	const host = document.createElement("div");
	host.style.cssText = "position:fixed;left:-100000px;top:0";
	clone.removeAttribute("drawable");
	host.append(clone);
	document.body.append(host);
	try {
		await decodeImages(clone);
		const { domToBlob } = await import("modern-screenshot");
		return await domToBlob(clone, { width: w, height: h, type: "image/png" });
	} finally {
		host.remove();
	}
}

const decodeImages = (el: HTMLElement) =>
	Promise.all(
		[...el.querySelectorAll("img")].map((i) => i.decode().catch(() => {})),
	);

export function downloadBlob(blob: Blob, name: string) {
	const a = document.createElement("a");
	a.href = URL.createObjectURL(blob);
	a.download = name;
	a.click();
	setTimeout(() => URL.revokeObjectURL(a.href), 1000);
}
