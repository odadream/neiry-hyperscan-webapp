// Thread/connection line vertex shader
// Draws sync connections between attractors as glowing threads
// All strands are always visible, but their collective thickness/brightness
// scales smoothly with sync value

uniform float uTime;
uniform vec3 uAttractors[3];
uniform float uSyncMatrix[3];  // sync01, sync02, sync12
uniform float uThreadGlow;

attribute float aPairIdx;      // 0=(0,1), 1=(0,2), 2=(1,2)
attribute float aSegmentT;     // 0.0 to 1.0 along the thread
attribute float aStrandIdx;    // which of multiple strands (0-7)

varying vec3 vColor;
varying float vAlpha;
varying float vGlow;

const vec3 PAIR_COLORS[3] = vec3[](
  vec3(0.0, 1.0, 0.8),   // 0-1: cyan-green
  vec3(1.0, 0.4, 0.0),   // 0-2: orange
  vec3(1.0, 0.0, 0.6)    // 1-2: magenta
);

float hash(float n) { return fract(sin(n) * 43758.5453123); }

// Smoothstep with sine ease for organic fade
float smoothFade(float x) {
  // Smoothstep then sine ease for very gentle curve
  float t = clamp(x, 0.0, 1.0);
  t = t * t * (3.0 - 2.0 * t);  // smoothstep
  return sin(t * 1.5708);         // sine ease-out
}

void main() {
  int pair = int(aPairIdx);
  float syncVal = uSyncMatrix[pair];

  int i0 = pair == 0 ? 0 : (pair == 1 ? 0 : 1);
  int i1 = pair == 0 ? 1 : (pair == 1 ? 2 : 2);

  vec3 p0 = uAttractors[i0];
  vec3 p1 = uAttractors[i1];

  // Global fade for entire thread bundle (all strands together)
  float bundleFade = smoothFade(syncVal);

  // Strand spread: wider when sync is high, collapses to center when low
  // But all 8 strands always exist, just get closer together
  float spread = 0.15 * (0.1 + syncVal * 0.9);
  float strandOffset = (aStrandIdx - 3.5) * spread;

  // Catenary / sag curve
  float t = aSegmentT;
  vec3 mid = mix(p0, p1, t);

  // Sag: more sag when sync is low (loose thread), tight when high
  float sag = (1.0 - syncVal * 0.7) * 1.5 * sin(t * 3.14159);
  mid.y -= sag;

  // Perpendicular offset for strand spread
  vec3 dir = normalize(p1 - p0);
  vec3 up = vec3(0.0, 1.0, 0.0);
  vec3 perp = normalize(cross(dir, up));
  if (length(perp) < 0.01) perp = vec3(1.0, 0.0, 0.0);

  // Organic wobble: more wobble when sync is high (energized)
  float wobble = sin(uTime * 2.0 + aStrandIdx * 1.5 + t * 10.0) * 0.08 * (0.2 + syncVal * 0.8);
  mid += perp * (strandOffset + wobble);

  // Traveling pulse along the thread
  float pulse = sin(uTime * 2.5 + t * 20.0 + aStrandIdx * 0.3) * 0.5 + 0.5;

  // Color: base pair color, overall brightness follows sync
  vec3 baseColor = PAIR_COLORS[pair];
  float brightness = 0.1 + bundleFade * 0.8 + pulse * 0.15 * bundleFade;
  vColor = baseColor * brightness;

  // Alpha: entire bundle fades smoothly
  // Minimum visibility so threads don't fully vanish (ghost threads)
  vAlpha = 0.05 + bundleFade * 0.75;

  // Glow: follows sync smoothly
  vGlow = bundleFade;

  gl_Position = projectionMatrix * modelViewMatrix * vec4(mid, 1.0);
}
