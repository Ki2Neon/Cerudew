import { ExtrudeGeometry, Group, Mesh, MeshStandardMaterial, Path, Shape } from "three";
import { GLTFExporter } from "three/addons/exporters/GLTFExporter.js";

// Original two-gear assembly shared by the README and landing page examples.
export async function assemblyGlb({ wheel = 0x25aac5, pinion = 0xffb251, curveSegments = 28 } = {}) {
  const group = new Group();
  const circle = (x, y, radius) => new Path().absarc(x, y, radius, 0, 2 * Math.PI);
  const extrude = (shape, color, x, z, depth) => {
    const geometry = new ExtrudeGeometry(shape, {
      depth, bevelThickness: 0.02, bevelSize: 0.014, bevelSegments: 2, curveSegments,
    });
    const part = new Mesh(geometry, new MeshStandardMaterial({ color, metalness: 0.3, roughness: 0.45 }));
    part.position.set(x, 0, z);
    group.add(part);
  };
  function gear(x, radius, teeth, color, phase) {
    const rim = new Shape();
    for (let i = 0; i < teeth; i++) {
      for (const [offset, relief] of [[0, -0.09], [0.18, 0.08], [0.48, 0.08], [0.66, -0.09]]) {
        const a = (i + offset + phase) * (2 * Math.PI / teeth);
        const p = [(radius + relief) * Math.cos(a), (radius + relief) * Math.sin(a)];
        if (!i && !offset) rim.moveTo(...p);
        else rim.lineTo(...p);
      }
    }
    rim.closePath();
    rim.holes.push(circle(0, 0, 0.2));
    for (let i = 0; i < 6; i++) {
      const a = i * Math.PI / 3;
      rim.holes.push(circle(0.62 * radius * Math.cos(a), 0.62 * radius * Math.sin(a), 0.15 * radius));
    }
    extrude(rim, color, x, 0, 0.36);
    const hub = new Shape().absarc(0, 0, 0.34, 0, 2 * Math.PI);
    hub.holes.push(circle(0, 0, 0.2));
    extrude(hub, color, x, 0.36, 0.12);
  }
  gear(-0.925, 1.35, 24, wheel, 0);
  gear(1.375, 0.9, 16, pinion, -0.16);
  // GLTFExporter uses FileReader only for reading binary blobs in this scene.
  globalThis.FileReader ??= class {
    async readAsArrayBuffer(blob) {
      this.result = await blob.arrayBuffer();
      this.onloadend?.();
    }
  };
  return Buffer.from(await new GLTFExporter().parseAsync(group, { binary: true }));
}
