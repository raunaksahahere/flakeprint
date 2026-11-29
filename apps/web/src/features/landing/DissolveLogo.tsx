'use client';

﻿import { useEffect, useRef } from "react";
import "./DissolveLogo.css";

export default function DissolveLogo() {
  const layerRef = useRef<HTMLDivElement>(null);
  const imageRef = useRef<HTMLImageElement>(null);

  useEffect(() => {
    const layer = layerRef.current;
    const image = imageRef.current;
    const hero = layer?.closest(".hero");

    if (!layer || !image || !hero) return;

    let mouseX = -2000;
    let mouseY = -2000;
    let active = false;
    let radius = 0;
    let frame = 0;

    const move = (event: Event) => {
      const e = event as PointerEvent;
      if (e.pointerType === "touch") return;

      mouseX = e.clientX;
      mouseY = e.clientY;
      active = true;
    };

    const leave = () => {
      active = false;
    };

    const animate = () => {
      const rect = image.getBoundingClientRect();

      const x = mouseX - rect.left;
      const y = mouseY - rect.top;

      const inside =
        active &&
        x >= -100 &&
        y >= -100 &&
        x <= rect.width + 100 &&
        y <= rect.height + 100;

      const target = inside ? 155 : 0;

      radius += (target - radius) * 0.09;

      layer.style.setProperty("--mouse-x", `${x}px`);
      layer.style.setProperty("--mouse-y", `${y}px`);
      layer.style.setProperty("--radius", `${radius}px`);

      frame = requestAnimationFrame(animate);
    };

    hero.addEventListener("pointermove", move);
    hero.addEventListener("pointerleave", leave);

    frame = requestAnimationFrame(animate);

    return () => {
      cancelAnimationFrame(frame);
      hero.removeEventListener("pointermove", move);
      hero.removeEventListener("pointerleave", leave);
    };
  }, []);

  return (
    <div className="dissolve-mascot" ref={layerRef} aria-hidden="true">
      <img
        ref={imageRef}
        src="/logo.jpeg"
        alt=""
        draggable={false}
      />
    </div>
  );
}
