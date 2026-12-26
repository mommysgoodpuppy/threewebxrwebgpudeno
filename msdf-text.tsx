import React, { forwardRef, useEffect, useMemo, useState } from "react";
import { ConstructWithPropsContext } from "./uikit-r3f.tsx";
import * as THREE from "three/webgpu";
import { MSDFTextGeometry, MSDFTextNodeMaterial } from "./vendor/three-msdf-text-utils/index.ts";
import type { WebXRRaythreeTextUserData } from "../../classes/webxrRaythreeUi.ts";

type MsdfFontAssets = {
  atlas: THREE.Texture;
  font: Record<string, unknown>;
};

/**
 * Fonts available to {@link MsdfText}, by id.
 *
 * Icons ride this path rather than getting one of their own: an icon font is a
 * font, so a glyph is drawn by the same MSDF pipeline as a letter and needs no
 * image support anywhere in the renderer. The only thing that had to become
 * plural was the atlas.
 *
 * Ligature lookup (`music_note` -> one glyph) is a shaping feature and MSDF
 * atlases are keyed by codepoint, so icons are addressed by codepoint instead —
 * see `classes/environment/ui/icons.ts` for the name-to-codepoint table.
 */
export const MSDF_FONTS = {
  roboto: {
    fnt: "./vendor/three-msdf-text-utils/demo/fonts/roboto/roboto-regular.fnt",
    png: "./vendor/three-msdf-text-utils/demo/fonts/roboto/roboto-regular.png",
  },
  "material-icons": {
    fnt: "../../resources/fonts/material-icons/material-icons.fnt",
    png: "../../resources/fonts/material-icons/material-icons.png",
  },
  /** As wide as Arial. */
  arimo: {
    fnt: "../../resources/fonts/arimo/arimo.fnt",
    png: "../../resources/fonts/arimo/arimo.png",
  },
} as const;

export type MsdfFontId = keyof typeof MSDF_FONTS;

export const DEFAULT_MSDF_FONT: MsdfFontId = "roboto";

const fontAssetsPromises = new Map<MsdfFontId, Promise<MsdfFontAssets>>();
/** Fonts already loaded, readable during render: see {@link ConstructWithPropsContext}. */
const loadedFontAssets = new Map<MsdfFontId, MsdfFontAssets>();

/** A font as read: its `.fnt` JSON and the decoded atlas, RGBA, first row at the top. */
export type MsdfFontData = { font: Record<string, unknown>; rgba: Uint8Array; width: number; height: number };

let readFont = readFontFiles;
/** Where fonts come from instead of files next to this module, such as in a browser. Set before any text. */
export function setMsdfFontReader(reader: (fontId: MsdfFontId) => Promise<MsdfFontData>): void {
  readFont = reader;
}

export async function readFontFiles(fontId: MsdfFontId): Promise<MsdfFontData> {
  const entry = MSDF_FONTS[fontId];
  const fontPath = new URL(entry.fnt, import.meta.url);
  const atlasPath = new URL(entry.png, import.meta.url);

  // Imported here so that a browser bundle, which reads fonts its own way, never runs them.
  const [fontText, atlasBytes, { Buffer }, { PNG }] = await Promise.all([
    Deno.readTextFile(fontPath),
    Deno.readFile(atlasPath),
    import("node:buffer"),
    import("pngjs"),
  ]);

  const png = PNG.sync.read(Buffer.from(atlasBytes));
  return {
    font: JSON.parse(fontText),
    rgba: new Uint8Array(png.data.buffer, png.data.byteOffset, png.data.byteLength),
    width: png.width,
    height: png.height,
  };
}

async function loadMsdfFontAssets(fontId: MsdfFontId): Promise<MsdfFontAssets> {
  const { font, rgba, width, height } = await readFont(fontId);
  const atlas = new THREE.DataTexture(
    rgba,
    width,
    height,
    THREE.RGBAFormat,
    THREE.UnsignedByteType,
  );
  atlas.flipY = true;
  atlas.needsUpdate = true;
  atlas.generateMipmaps = false;
  atlas.minFilter = THREE.LinearFilter;
  atlas.magFilter = THREE.LinearFilter;

  return { atlas, font };
}

export function getMsdfFontAssets(
  fontId: MsdfFontId = DEFAULT_MSDF_FONT,
): Promise<MsdfFontAssets> {
  let promise = fontAssetsPromises.get(fontId);
  if (promise == null) {
    promise = loadMsdfFontAssets(fontId).then((assets) => {
      loadedFontAssets.set(fontId, assets);
      return assets;
    });
    fontAssetsPromises.set(fontId, promise);
  }
  return promise;
}

/** The font's assets if they have finished loading. */
export function peekMsdfFontAssets(
  fontId: MsdfFontId = DEFAULT_MSDF_FONT,
): MsdfFontAssets | undefined {
  return loadedFontAssets.get(fontId);
}

/** Loads every font in {@link MSDF_FONTS}. */
export function loadAllMsdfFonts(): Promise<unknown> {
  return Promise.all(Object.keys(MSDF_FONTS).map((id) => getMsdfFontAssets(id as MsdfFontId)));
}

export type MsdfTextMetrics = {
  bounds: {
    minX: number;
    maxX: number;
    minY: number;
    maxY: number;
  };
  lineHeight: number;
  scale: number;
  width: number;
  height: number;
};

export async function measureMsdfText(
  text: string,
  fontSize: number,
  width?: number,
  align: "left" | "center" | "right" = "left",
  fontId: MsdfFontId = DEFAULT_MSDF_FONT,
): Promise<MsdfTextMetrics> {
  return measureWithAssets(await getMsdfFontAssets(fontId), text, fontSize, width, align);
}

/** {@link measureMsdfText} if the font has loaded, otherwise undefined. */
export function measureMsdfTextNow(
  text: string,
  fontSize: number,
  width?: number,
  align: "left" | "center" | "right" = "left",
  fontId: MsdfFontId = DEFAULT_MSDF_FONT,
): MsdfTextMetrics | undefined {
  const assets = loadedFontAssets.get(fontId);
  return assets && measureWithAssets(assets, text, fontSize, width, align);
}

function measureWithAssets(
  assets: MsdfFontAssets,
  text: string,
  fontSize: number,
  width: number | undefined,
  align: "left" | "center" | "right",
): MsdfTextMetrics {
  const geometry = new MSDFTextGeometry({
    text,
    font: assets.font,
    width,
    align,
  });
  const position = geometry.getAttribute("position");
  let minX = 0;
  let maxX = 0;
  let minY = 0;
  let maxY = 0;
  if (position != null && position.count > 0) {
    minX = maxX = position.getX(0);
    minY = maxY = position.getY(0);
    for (let i = 1; i < position.count; i++) {
      const x = position.getX(i);
      const y = position.getY(i);
      minX = Math.min(minX, x);
      maxX = Math.max(maxX, x);
      minY = Math.min(minY, y);
      maxY = Math.max(maxY, y);
    }
  }
  const lineHeight = Number(
    (assets.font as { common?: { lineHeight?: number } }).common?.lineHeight ?? 84,
  );
  const scale = fontSize / lineHeight;
  geometry.dispose();
  return {
    bounds: { minX, maxX, minY, maxY },
    lineHeight,
    scale,
    width: (maxX - minX) * scale,
    height: (maxY - minY) * scale,
  };
}

function adaptMaterialForUIKit(
  material: InstanceType<typeof MSDFTextNodeMaterial>,
  color: string | number | THREE.Color,
) {
  const colorUniform = (material as unknown as { color: { value: THREE.Color } }).color;
  const opacityUniform = (material as unknown as { opacity: { value: number } }).opacity;
  const compatColor = new THREE.Color(color);
  colorUniform.value.copy(compatColor);

  Object.defineProperty(material, "color", {
    configurable: true,
    enumerable: true,
    get: () => compatColor,
    set: (value: string | number | THREE.Color) => {
      compatColor.set(value);
      colorUniform.value.copy(compatColor);
    },
  });

  Object.defineProperty(material, "opacity", {
    configurable: true,
    enumerable: true,
    get: () => opacityUniform.value,
    set: (value: number) => {
      opacityUniform.value = value;
    },
  });
}

export type MsdfTextProps = {
  text: string;
  color?: string | number | THREE.Color;
  opacity?: number;
  fontSize?: number;
  width?: number;
  align?: "left" | "center" | "right";
  anchorX?: "left" | "center" | "right";
  position?: [number, number, number];
  font?: MsdfFontId;
};

export const MsdfText = forwardRef<any, MsdfTextProps>(function MsdfText({
  text,
  color = 0xffffff,
  opacity = 1,
  fontSize = 0.00035,
  width,
  align = "left",
  anchorX = "left",
  position = [0, 0, 0],
  font = DEFAULT_MSDF_FONT,
}: MsdfTextProps, forwardedRef) {
  // Take an already loaded font now. A hidden <Activity> runs no effects, so the text would stay
  // empty until its first reveal; a visible mount would draw nothing for a frame. The effect is
  // the fallback for a font that is still loading.
  const [loaded, setLoaded] = useState<{ font: MsdfFontId; assets: MsdfFontAssets } | null>(
    () => {
      const assets = peekMsdfFontAssets(font);
      return assets ? { font, assets } : null;
    },
  );
  const assets = loaded?.assets ?? null;
  const loadedFont = loaded?.font;

  useEffect(() => {
    if (loadedFont === font) return;
    let cancelled = false;
    getMsdfFontAssets(font).then((nextAssets) => {
      if (!cancelled) {
        setLoaded({ font, assets: nextAssets });
      }
    });
    return () => {
      cancelled = true;
    };
  }, [font, loadedFont]);

  const geometry = useMemo(() => {
    if (assets == null) {
      return null;
    }
    return new MSDFTextGeometry({
      text,
      font: assets.font,
      width,
      align,
    });
  }, [align, assets, text, width]);

  const material = useMemo(() => {
    if (assets == null) {
      return null;
    }
    const nextMaterial = new MSDFTextNodeMaterial({
      map: assets.atlas as any,
      color: color as any,
      opacity,
    });
    adaptMaterialForUIKit(nextMaterial, color);
    nextMaterial.side = THREE.DoubleSide as any;
    nextMaterial.transparent = true;
    nextMaterial.alphaTest = 0.01;
    nextMaterial.depthWrite = false;
    nextMaterial.depthTest = false;
    return nextMaterial;
  }, [assets, color, opacity]);

  useEffect(() => {
    return () => {
      geometry?.dispose();
    };
  }, [geometry]);

  if (geometry == null || material == null) {
    return null;
  }

  geometry.computeBoundingBox();
  const layoutWidth = (geometry.layout?.width ?? 0) * fontSize;
  const xOffset = anchorX === "center"
    ? -layoutWidth * 0.5
    : anchorX === "right"
    ? -layoutWidth
    : 0;
  const colorValue = new THREE.Color(color);
  const textUserData: WebXRRaythreeTextUserData = {
    text,
    color: [colorValue.r, colorValue.g, colorValue.b, opacity],
    fontSize,
    align,
    anchorX,
    font,
    bounds: {
      minX: geometry.boundingBox?.min.x ?? 0,
      maxX: geometry.boundingBox?.max.x ?? 0,
      minY: geometry.boundingBox?.min.y ?? 0,
      maxY: geometry.boundingBox?.max.y ?? 0,
    },
  };

  return React.createElement("mesh", {
    ref: forwardedRef,
    geometry,
    material,
    rotation: [Math.PI, 0, 0],
    position: [position[0] + xOffset, position[1], position[2]],
    scale: [fontSize, fontSize, fontSize],
    userData: { raythreeUiText: textUserData },
  });
});
