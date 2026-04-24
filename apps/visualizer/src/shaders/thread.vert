// Thread/connection line vertex shader
// Draws sync connections between attractors as glowing threads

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

void main() {
  int pair = int(aPairIdx);
  float syncVal = uSyncMatrix[pair];

  int i0 = pair == 0 ? 0 : (pair == 1 ? 0 : 1);
  int i1 = pair == 0 ? 1 : (pair == 1 ? 2 : 2);

  vec3 p0 = uAttractors[i0];
  vec3 p1 = uAttractors[i1];

  // Multiple strands per connection
  float strandOffset = (aStrandIdx - 3.5) * 0.15 * syncVal;

  // Catenary / sag curve
  float t = aSegmentT;
  vec3 mid = mix(p0, p1, t);

  // Sag based on sync strength (more sync = tighter, less sag)
  float sag = (1.0 - syncVal) * 2.0 * sin(t * 3.14159);
  mid.y -= sag;

  // Perpendicular offset for strand spread
  vec3 dir = normalize(p1 - p0);
  vec3 up = vec3(0.0, 1.0, 0.0);
  vec3 perp = normalize(cross(dir, up));
  if (length(perp) < 0.01) perp = vec3(1.0, 0.0, 0.0);

  // Organic wobble
  float wobble = sin(uTime * 2.0 + aStrandIdx * 1.5 + t * 10.0) * 0.1 * syncVal;
  mid += perp * (strandOffset + wobble);

  // Pulse along the thread
  float pulse = sin(uTime * 3.0 + t * 20.0) * 0.5 + 0.5;

  // Color: base pair color, brighter with sync
  vec3 baseColor = PAIR_COLORS[pair];
  vColor = baseColor * (0.3 + syncVal * 0.7 + pulse * 0.3 * syncVal);

  // Alpha: more strands visible when sync is high
  float strandVisibility = smoothstep(aStrandIdx / 8.0, (aStrandIdx + 1.0) / 8.0, syncVal);
  vAlpha = strandVisibility * (0.2 + syncVal * 0.8);
  vGlow = syncVal;

  gl_Position = projectionMatrix * modelViewMatrix * vec4(mid, 1.0);
}
