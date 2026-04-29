// Thread fragment shader - glowing fiber optic lines

varying vec3 vColor;
varying float vAlpha;
varying float vGlow;

void main() {
  // Core glow
  vec3 color = vColor * (1.0 + vGlow * 2.0);

  // Bloom simulation
  color += vColor * vGlow * 0.5;

  // Scanline on threads
  float scan = sin(gl_FragCoord.y * 2.0) * 0.1 + 0.9;
  color *= scan;

  gl_FragColor = vec4(color, vAlpha * 0.8);
}
