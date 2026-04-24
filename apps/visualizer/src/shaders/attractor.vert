// Attractor core vertex shader
// The central "node" for each person — a glowing tech-noir orb

uniform float uTime;
uniform vec3 uAttractors[3];
uniform vec4 uBandPowers[3];

attribute vec3 aPosition;
attribute float aAttractorIdx;

varying vec3 vColor;
varying float vIntensity;
varying vec3 vWorldPos;

const vec3 ATTRACTOR_COLORS[3] = vec3[](
  vec3(0.0, 0.94, 1.0),
  vec3(1.0, 0.0, 0.33),
  vec3(1.0, 0.65, 0.0)
);

void main() {
  int idx = int(aAttractorIdx);
  vec3 center = uAttractors[idx];
  vec4 bands = uBandPowers[idx];

  // Breathing scale based on total activity
  float activity = bands.x + bands.y + bands.z + bands.w;
  float breath = 1.0 + sin(uTime * 2.0) * 0.1 + activity * 0.3;

  vec3 pos = center + aPosition * breath * 0.15;

  vColor = ATTRACTOR_COLORS[idx];
  vIntensity = 0.5 + activity * 0.5;
  vWorldPos = pos;

  gl_Position = projectionMatrix * modelViewMatrix * vec4(pos, 1.0);
}
