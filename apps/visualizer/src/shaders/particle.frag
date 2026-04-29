// Particle fragment shader - Tech Noir glow

varying vec3 vColor;
varying float vBrightness;
varying float vBandPower;

void main() {
  // Circular particle with soft edge
  vec2 coord = gl_PointCoord - vec2(0.5);
  float dist = length(coord);
  if (dist > 0.5) discard;

  // Soft glow falloff
  float alpha = 1.0 - smoothstep(0.0, 0.5, dist);
  alpha = pow(alpha, 1.5);

  // Core bright, edge dim
  float core = 1.0 - smoothstep(0.0, 0.15, dist);

  // Tech noir: cyan/magenta chromatic aberration simulation
  vec3 color = vColor * vBrightness;
  color += vec3(0.0, 0.3, 0.5) * core * vBandPower; // cyan core glow
  color += vec3(0.5, 0.0, 0.2) * (1.0 - core) * 0.3; // magenta fringe

  // Scanline effect
  float scanline = sin(gl_FragCoord.y * 0.5 + vBandPower * 10.0) * 0.5 + 0.5;
  color *= 0.85 + scanline * 0.15;

  // Vignette on particle
  color *= alpha;

  gl_FragColor = vec4(color, alpha * 0.9);
}
