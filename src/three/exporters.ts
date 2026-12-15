import * as THREE from 'three';

function cloneCleanExportGroup(source: THREE.Group): THREE.Group {
  const clean = new THREE.Group();
  clean.name = 'Atelier_Modul3D_Meuble';
  source.updateMatrixWorld(true);

  source.traverse((obj) => {
    if (!(obj instanceof THREE.Mesh)) return;
    if (obj.userData?.isRaycastProxy || obj.userData?.isHelperOverlay) return;
    if (!obj.visible) return;
    const clonedMesh = new THREE.Mesh(obj.geometry, obj.material);
    clonedMesh.name = obj.name || 'panneau';
    const relMatrix = new THREE.Matrix4().copy(source.matrixWorld).invert().multiply(obj.matrixWorld);
    relMatrix.decompose(clonedMesh.position, clonedMesh.quaternion, clonedMesh.scale);
    clean.add(clonedMesh);
  });

  return clean;
}

export async function generateGlbBlob(furnitureGroup: THREE.Group): Promise<Blob> {
  const { GLTFExporter } = await import('three/addons/exporters/GLTFExporter.js');
  const exporter = new GLTFExporter();
  const clean = cloneCleanExportGroup(furnitureGroup);
  const buffer = (await exporter.parseAsync(clean, { binary: true })) as ArrayBuffer;
  return new Blob([buffer], { type: 'model/gltf-binary' });
}

export async function generateUsdzBlob(furnitureGroup: THREE.Group): Promise<Blob> {
  const { USDZExporter } = await import('three/addons/exporters/USDZExporter.js');
  const exporter = new USDZExporter();
  const clean = cloneCleanExportGroup(furnitureGroup);
  const arrayBuffer = await exporter.parseAsync(clean);
  return new Blob([arrayBuffer], { type: 'model/vnd.usdz+zip' });
}

export function triggerBlobDownload(blob: Blob, filename: string) {
  const url = URL.createObjectURL(blob);
  const a = document.createElement('a');
  a.href = url;
  a.download = filename;
  a.click();
  window.setTimeout(() => URL.revokeObjectURL(url), 4000);
}
