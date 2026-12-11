import React, { forwardRef, useEffect, useLayoutEffect, useMemo, useRef, useState } from "react";
import * as THREE from "three/webgpu";
import { computed, Signal } from "@preact/signals-core";
import {
  Container as UIKitContainer,
  type ContainerProperties as UIKitContainerProperties,
  Content,
} from "./uikit-r3f.tsx";
import {
  DEFAULT_MSDF_FONT,
  measureMsdfText,
  measureMsdfTextNow,
  type MsdfFontId,
  MsdfText,
} from "./msdf-text.tsx";

type ColorValue = string | number;

export type ContainerProps = UIKitContainerProperties & {
  children?: React.ReactNode;
  backgroundOpacity?: number;
};

/** A background colour with `opacity` folded into its alpha. */
function backgroundWithOpacity(color: unknown, opacity: number): unknown {
  if (color == null || opacity >= 1) return color;
  if (opacity <= 0) return "transparent";
  if (color === "transparent") return color;
  // Already carries an alpha of its own: leave it.
  if (typeof color === "string" && (color.startsWith("rgba(") || /^#([0-9a-f]{4}|[0-9a-f]{8})$/i.test(color))) {
    return color;
  }
  const rgb = new THREE.Color(color as THREE.ColorRepresentation);
  const channel = (value: number) => Math.round(value * 255);
  return `rgba(${channel(rgb.r)}, ${channel(rgb.g)}, ${channel(rgb.b)}, ${opacity})`;
}

/**
 * `backgroundOpacity` is applied here, as the background colour's alpha. The vendored uikit
 * has no such property (its panel shader takes the alpha from the colour), so passed through it
 * was ignored: a `backgroundOpacity={0}` fill drew at full strength. It is not `opacity` either,
 * which scales the whole element *including its border and its children*, so an outline-only
 * element (transparent fill, visible border) would vanish. A signal colour (a spring) stays a
 * signal.
 */
export const Container = forwardRef<any, ContainerProps>(
  ({ backgroundOpacity, backgroundColor, ...props }, forwardedRef) => {
    const opacity = backgroundOpacity ?? 1;
    const background = useMemo(
      () =>
        backgroundColor instanceof Signal
          ? computed(() => backgroundWithOpacity(backgroundColor.value, opacity))
          : backgroundWithOpacity(backgroundColor, opacity),
      [backgroundColor, opacity],
    );
    return (
      <UIKitContainer
        ref={forwardedRef}
        backgroundColor={background as UIKitContainerProperties["backgroundColor"]}
        {...props}
      />
    );
  },
);

type TextProps = Omit<UIKitContainerProperties, "children" | "width" | "height" | "color"> & {
  children: React.ReactNode;
  color?: ColorValue;
  fontSize?: number;
  fontWeight?: string | number;
  pixelSize?: number;
  textAlign?: "left" | "center" | "right";
  /** Which MSDF atlas to draw from. Icons are just a different font. */
  font?: MsdfFontId;
};

export const Text = forwardRef<any, TextProps>(function Text({
  children,
  color = "#ffffff",
  fontSize = 16,
  fontWeight: _fontWeight,
  pixelSize = 0.001,
  textAlign = "left",
  font = DEFAULT_MSDF_FONT,
  ...props
}: TextProps, forwardedRef) {
  const text = String(children ?? "");
  const key = `${font}\u0000${fontSize}\u0000${textAlign}\u0000${text}`;
  // Measure synchronously on every render once the font is loaded so dynamic text changes (e.g.
  // hover tooltips) never render a frame with the previous string's Content box dimensions.
  const syncMetrics = useMemo(
    () => measureMsdfTextNow(text, fontSize, undefined, textAlign, font),
    [font, fontSize, text, textAlign],
  );
  const [asyncMeasured, setAsyncMeasured] = useState<{
    key: string;
    metrics: {
      width: number;
      height: number;
      bounds: { minX: number; maxX: number; minY: number; maxY: number };
      scale: number;
    };
  } | null>(null);

  useEffect(() => {
    if (syncMetrics != null || asyncMeasured?.key === key) return;
    let cancelled = false;
    measureMsdfText(text, fontSize, undefined, textAlign, font).then((nextMetrics) => {
      if (!cancelled) {
        setAsyncMeasured({ key, metrics: nextMetrics });
      }
    });
    return () => {
      cancelled = true;
    };
  }, [asyncMeasured?.key, font, fontSize, key, syncMetrics, text, textAlign]);

  const metrics = syncMetrics ??
    (asyncMeasured?.key === key ? asyncMeasured.metrics : {
      width: Math.max(1, text.length * fontSize * 0.6),
      height: fontSize,
      bounds: { minX: 0, maxX: fontSize, minY: -fontSize, maxY: 0 },
      scale: fontSize / 84,
    });

  // uikit's Content wires its child's transform and bounding box in `notifyAncestorsChanged`, which
  // it defers to a `setTimeout(0)` after a child is added and never reruns when the child's
  // geometry is rebuilt. Notify both in layout (before the next frame) and after commit (once
  // Content's `useSetup` effect has applied any updated width/height props).
  const contentRef = useRef<{ notifyAncestorsChanged?: () => void } | null>(null);
  useLayoutEffect(() => {
    contentRef.current?.notifyAncestorsChanged?.();
  }, [key, metrics]);
  useEffect(() => {
    contentRef.current?.notifyAncestorsChanged?.();
  }, [key, metrics]);

  const width = Math.max(1, metrics.width);
  const height = Math.max(1, metrics.height);
  const worldScale = metrics.scale * pixelSize;
  const worldWidth = width * pixelSize;
  const worldHeight = height * pixelSize;
  const textPosition: [number, number, number] = [
    -worldWidth * 0.5 - metrics.bounds.minX * worldScale,
    worldHeight * 0.5 - metrics.bounds.maxY * worldScale,
    0.001,
  ];

  return (
    <Content ref={contentRef} width={width} height={height} flexShrink={0} {...props}>
      <MsdfText
        ref={forwardedRef}
        text={text}
        font={font}
        color={color}
        fontSize={worldScale}
        align={textAlign}
        position={textPosition}
      />
    </Content>
  );
});

type ButtonProps = ContainerProps & {
  hover?: Pick<ContainerProps, "backgroundColor" | "backgroundOpacity">;
  onClick?: () => void;
};

export function Button(
  { hover, onClick, children, backgroundColor, backgroundOpacity, ...props }: ButtonProps,
) {
  const [hovered, setHovered] = useState(false);
  const activeBackgroundColor = hovered
    ? hover?.backgroundColor ?? backgroundColor
    : backgroundColor;
  const activeBackgroundOpacity = hovered
    ? hover?.backgroundOpacity ?? backgroundOpacity
    : backgroundOpacity;

  return (
    <Container
      {...props}
      backgroundColor={activeBackgroundColor}
      backgroundOpacity={activeBackgroundOpacity}
      onPointerOver={() => setHovered(true)}
      onPointerOut={() => setHovered(false)}
      onClick={onClick}
    >
      {children}
    </Container>
  );
}
