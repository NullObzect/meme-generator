import { createFileRoute } from "@tanstack/react-router";
import { Editor } from "#/editor/Editor";

// Editor needs DOM APIs (IndexedDB, canvas feature detection) from the first render.
export const Route = createFileRoute("/")({ ssr: false, component: Editor });
