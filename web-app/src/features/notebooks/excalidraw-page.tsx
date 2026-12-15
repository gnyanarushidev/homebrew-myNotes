"use client";

import dynamic from "next/dynamic";
import { useCallback, useEffect, useRef, useState } from "react";
import type { AppState, ExcalidrawImperativeAPI } from "@excalidraw/excalidraw/types";
import type { ExcalidrawElement } from "@excalidraw/excalidraw/element/types";
import type { NotePage, Stroke } from "@/lib/notebook";
import type { EditorTool } from "./page-canvas";
import { dimensions, paperHex } from "@/lib/notebook";
import { strokePoints } from "@/lib/drawing";

const Excalidraw = dynamic(
  async () => (await import("@excalidraw/excalidraw")).Excalidraw,
  { ssr: false },
);

type Props = {
  page: NotePage;
  index: number;
  zoom: number;
  paperColor: NotePage["color"];
  tool: EditorTool;
  color: string;
  width: number;
  opacity: number;
  onSceneChange: (drawing: NonNullable<NotePage["drawing"]>, strokes: Stroke[]) => void;
  onPointerActivity: (active: boolean) => void;
};

function legacyStrokeToElements(strokes: Stroke[]): readonly ExcalidrawElement[] {
  return strokes.map((stroke, index) => {
    const points = strokePoints(stroke).map((point) => [point.x, point.y] as [number, number]);
    const first = points[0] ?? [0, 0];
    const last = points.at(-1) ?? first;
    const common = {
      id: stroke.id,
      x: first[0],
      y: first[1],
      width: Math.max(1, Math.abs(last[0] - first[0])),
      height: Math.max(1, Math.abs(last[1] - first[1])),
      angle: 0,
      strokeColor: stroke.rgba
        ? `rgba(${Math.round(stroke.rgba.red * 255)}, ${Math.round(stroke.rgba.green * 255)}, ${Math.round(stroke.rgba.blue * 255)}, ${stroke.rgba.alpha})`
        : stroke.color,
      backgroundColor: "transparent",
      fillStyle: "solid",
      strokeWidth: stroke.width,
      strokeStyle: "solid",
      roughness: 0,
      opacity: stroke.opacity * 100,
      seed: index + 1,
      version: 1,
      versionNonce: index + 1,
      isDeleted: false,
      groupIds: [],
      frameId: null,
      boundElements: null,
      updated: Date.now(),
      link: null,
      locked: false,
      customData: null,
    };
    if (["pen", "pencil", "highlighter"].includes(stroke.tool)) {
      return {
        ...common,
        type: "freedraw",
        points: points.map(([x, y]) => [x - first[0], y - first[1], 0.5]),
        pressures: points.map(() => 0.5),
        simulatePressure: true,
        lastCommittedPoint: null,
      } as unknown as ExcalidrawElement;
    }
    if (stroke.tool === "rectangle") {
      return { ...common, type: "rectangle", roundness: null } as unknown as ExcalidrawElement;
    }
    if (stroke.tool === "circle") {
      return { ...common, type: "ellipse" } as unknown as ExcalidrawElement;
    }
    if (stroke.tool === "arrow") {
      return { ...common, type: "arrow", points: points.map(([x, y]) => [x - first[0], y - first[1]]), startBinding: null, endBinding: null, lastCommittedPoint: null, startArrowhead: null, endArrowhead: "arrow" } as unknown as ExcalidrawElement;
    }
    return { ...common, type: "line", points: points.map(([x, y]) => [x - first[0], y - first[1]]), startBinding: null, endBinding: null, lastCommittedPoint: null, startArrowhead: null, endArrowhead: null } as unknown as ExcalidrawElement;
  });
}

function rgbToHex(color: unknown): string {
  if (typeof color !== "string") return "#000000";
  const rgba = color.match(/rgba?\(\s*([\d.]+)[,\s]+([\d.]+)[,\s]+([\d.]+)(?:[,\s/]+([\d.]+))?\s*\)/i);
  if (rgba) {
    return `#${[rgba[1], rgba[2], rgba[3]].map((value) => Math.round(Number(value)).toString(16).padStart(2, "0")).join("")}`;
  }
  return /^#[0-9a-f]{6}$/i.test(color) ? color.toLowerCase() : "#000000";
}

function elementsToLegacyStrokes(elements: readonly ExcalidrawElement[]): Stroke[] {
  return elements.flatMap((element) => {
    if (element.isDeleted) return [];
    const record = element as unknown as {
      id: string;
      type: string;
      x: number;
      y: number;
      width: number;
      height: number;
      points?: [number, number, number?][];
      strokeColor?: unknown;
      strokeWidth?: number;
      opacity?: number;
    };
    let tool: Stroke["tool"];
    let geometry: "shape" | "polyline";
    let points: { x: number; y: number }[] = [];
    if (record.type === "freedraw") {
      tool = "pen";
      geometry = "polyline";
      points = (record.points ?? []).map(([x, y]) => ({ x: record.x + x, y: record.y + y }));
    } else if (record.type === "rectangle") {
      tool = "rectangle";
      geometry = "polyline";
      points = [{ x: record.x, y: record.y }, { x: record.x + record.width, y: record.y }, { x: record.x + record.width, y: record.y + record.height }, { x: record.x, y: record.y + record.height }, { x: record.x, y: record.y }];
    } else if (record.type === "ellipse") {
      tool = "circle";
      geometry = "shape";
      points = [{ x: record.x, y: record.y }, { x: record.x + record.width, y: record.y + record.height }];
    } else if (record.type === "arrow") {
      tool = "arrow";
      geometry = "shape";
      points = (record.points?.length ? record.points : [[0, 0], [record.width, record.height]]) .map(([x, y]) => ({ x: record.x + x, y: record.y + y }));
    } else if (record.type === "line") {
      tool = "line";
      geometry = "shape";
      points = (record.points?.length ? record.points : [[0, 0], [record.width, record.height]]) .map(([x, y]) => ({ x: record.x + x, y: record.y + y }));
    } else {
      return [];
    }
    if (!points.length) return [];
    const width = Number.isFinite(record.strokeWidth) ? Math.min(100, Math.max(.1, record.strokeWidth!)) : 3;
    const opacity = Number.isFinite(record.opacity) ? Math.min(1, Math.max(.01, record.opacity! / 100)) : 1;
    return [{
      id: record.id,
      tool,
      geometry,
      points,
      color: rgbToHex(record.strokeColor),
      width,
      opacity,
    }];
  });
}

function excalidrawToolType(tool: EditorTool): "rectangle" | "line" | "arrow" | "text" | "eraser" | "hand" | "freedraw" | "ellipse" | "selection" {
  if (tool === "lasso") return "selection";
  if (tool === "hand") return "hand";
  if (tool === "text") return "text";
  if (tool === "eraser") return "eraser";
  if (tool === "rectangle") return "rectangle";
  if (tool === "circle") return "ellipse";
  if (tool === "arrow") return "arrow";
  if (tool === "line") return "line";
  return "freedraw";
}

export default function ExcalidrawPage({ page, index, zoom, paperColor, tool, color, width, opacity, onSceneChange, onPointerActivity }: Props) {
  const size = dimensions(page.size);
  const api = useRef<ExcalidrawImperativeAPI | null>(null);
  const changeTimer = useRef<ReturnType<typeof setTimeout> | null>(null);
  const [elements, setElements] = useState<readonly ExcalidrawElement[]>(() =>
    page.drawing?.elements as readonly ExcalidrawElement[] ?? legacyStrokeToElements(page.strokes),
  );

  const onChange = useCallback((nextElements: readonly ExcalidrawElement[], appState: AppState) => {
    setElements(nextElements);
    if (changeTimer.current) clearTimeout(changeTimer.current);
    changeTimer.current = setTimeout(() => {
      const drawing: NonNullable<NotePage["drawing"]> = {
        engine: "excalidraw",
        engineVersion: "0.18.1",
        sceneVersion: (page.drawing?.sceneVersion ?? 0) + 1,
        elements: nextElements as unknown[],
        appState: appState as unknown as Record<string, unknown>,
        assets: [],
      };
      onSceneChange(drawing, elementsToLegacyStrokes(nextElements));
    }, 250);
  }, [onSceneChange, page.drawing?.sceneVersion]);

  useEffect(() => () => {
    if (changeTimer.current) clearTimeout(changeTimer.current);
  }, []);

  useEffect(() => {
    api.current?.setActiveTool({ type: excalidrawToolType(tool) });
  }, [tool]);

  useEffect(() => {
    api.current?.updateScene({
      appState: {
        currentItemStrokeColor: color,
        currentItemStrokeWidth: width,
        currentItemOpacity: opacity * 100,
      },
    });
  }, [color, width, opacity]);

  function publishPointerScene() {
    if (!api.current) return;
    const nextElements = api.current.getSceneElements();
    const appState = api.current.getAppState();
    if (changeTimer.current) clearTimeout(changeTimer.current);
    changeTimer.current = setTimeout(() => {
      const drawing: NonNullable<NotePage["drawing"]> = {
        engine: "excalidraw",
        engineVersion: "0.18.1",
        sceneVersion: (page.drawing?.sceneVersion ?? 0) + 1,
        elements: nextElements as unknown[],
        appState: appState as unknown as Record<string, unknown>,
        assets: [],
      };
      onSceneChange(drawing, elementsToLegacyStrokes(nextElements));
    }, 50);
  }

  const scale = zoom / 100;
  return (
    <div
      role="application"
      aria-label={`Drawing page ${index + 1}`}
      data-page-id={page.id}
      data-stroke-count={elements.filter((element) => !element.isDeleted).length}
      style={{ width: size.width * scale, height: size.height * scale, overflow: "hidden", touchAction: "none" }}
      onPointerDown={() => onPointerActivity(true)}
      onPointerUp={() => { onPointerActivity(false); publishPointerScene(); }}
      onPointerCancel={() => { onPointerActivity(false); publishPointerScene(); }}
    >
      <div style={{ width: size.width, height: size.height, transform: `scale(${scale})`, transformOrigin: "top left" }}>
        <Excalidraw
          excalidrawAPI={(nextApi) => {
            api.current = nextApi;
            nextApi.setActiveTool({ type: excalidrawToolType(tool) });
            nextApi.updateScene({
              appState: {
                currentItemStrokeColor: color,
                currentItemStrokeWidth: width,
                currentItemOpacity: opacity * 100,
              },
            });
          }}
          initialData={{ elements, appState: { viewBackgroundColor: paperHex[paperColor], currentItemStrokeWidth: 3, zenModeEnabled: true } }}
          onChange={onChange}
          detectScroll={false}
          handleKeyboardGlobally={false}
          theme={paperColor === "dark" ? "dark" : "light"}
          UIOptions={{ canvasActions: { clearCanvas: false, export: false, loadScene: false, saveToActiveFile: false, saveAsImage: false, toggleTheme: false } }}
          viewModeEnabled={false}
        />
      </div>
    </div>
  );
}
