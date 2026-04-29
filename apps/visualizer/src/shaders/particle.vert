// Particle vertex shader - Tech Noir attractor system
// Each particle belongs to one of 3 attractors (people)
// Particles orbit their attractor and form spindles when band power is high

uniform float uTime;
uniform vec3 uAttractors[3];           // positions of 3 people
uniform vec4 uBandPowers[3];           // [theta, alpha, beta, gamma] per person
uniform float uSyncMatrix[3];          // flattened upper-triangular sync values
uniform float uSpindleThreshold;       // when band > this, form spindle
uniform float uParticleSize;

attribute float aAttractorIdx;         // 0, 1, or 2
attribute float aBandIdx;              // 0=theta, 1=alpha, 2=beta, 3=gamma
attribute float aOrbitRadius;
attribute float aOrbitSpeed;
attribute float aOrbitPhase;
attribute float aSpindlePhase;

varying vec3 vColor;
varying float vBrightness;
varying float vBandPower;

// Tech Noir palette
const vec3 COLORS[4] = vec3[](
  vec3(0.0, 0.8, 1.0),   // theta: cyan
  vec3(0.5, 0.0, 1.0),   // alpha: violet
  vec3(1.0, 0.0, 0.4),   // beta: magenta-red
  vec3(1.0, 0.6, 0.0)    // gamma: amber
);

const vec3 ATTRACTOR_COLORS[3] = vec3[](
  vec3(0.0, 0.94, 1.0),   // P1: electric cyan
  vec3(1.0, 0.0, 0.33),   // P2: neon crimson
  vec3(1.0, 0.65, 0.0)    // P3: hot amber
);

// Pseudo-random
float hash(float n) { return fract(sin(n) * 43758.5453123); }

// 3D noise
vec3 hash3(float n) {
  return vec3(
    hash(n),
    hash(n + 37.0),
    hash(n + 73.0)
  );
}

void main() {
  int attrIdx = int(aAttractorIdx);
  int bandIdx = int(aBandIdx);

  vec3 attractorPos = uAttractors[attrIdx];
  float bandPower = uBandPowers[attrIdx][bandIdx];
  vBandPower = bandPower;

  // Base orbit
  float t = uTime * aOrbitSpeed + aOrbitPhase;
  float orbitR = aOrbitRadius * (0.8 + 0.2 * sin(t * 0.7));

  // Spindle formation: when band power is high, particles clump
  float spindleStrength = smoothstep(uSpindleThreshold - 0.1, uSpindleThreshold + 0.1, bandPower);
  float spindleAngle = aSpindlePhase + t * 2.0;

  // Orbit orientation (tumbling)
  vec3 orbitAxis = normalize(hash3(aOrbitPhase * 100.0) - 0.5);
  float ca = cos(t * 0.3);
  float sa = sin(t * 0.3);
  mat3 rot;
  rot[0] = vec3(ca + orbitAxis.x*orbitAxis.x*(1.0-ca), orbitAxis.x*orbitAxis.y*(1.0-ca)-orbitAxis.z*sa, orbitAxis.x*orbitAxis.z*(1.0-ca)+orbitAxis.y*sa);
  rot[1] = vec3(orbitAxis.y*orbitAxis.x*(1.0-ca)+orbitAxis.z*sa, ca+orbitAxis.y*orbitAxis.y*(1.0-ca), orbitAxis.y*orbitAxis.z*(1.0-ca)-orbitAxis.x*sa);
  rot[2] = vec3(orbitAxis.z*orbitAxis.x*(1.0-ca)-orbitAxis.y*sa, orbitAxis.z*orbitAxis.y*(1.0-ca)+orbitAxis.x*sa, ca+orbitAxis.z*orbitAxis.z*(1.0-ca));

  // Base position: spherical distribution
  float theta = t + aOrbitPhase * 6.28;
  float phi = aOrbitPhase * 3.14 + sin(t * 0.5) * 0.5;
  vec3 localPos = vec3(
    orbitR * sin(phi) * cos(theta),
    orbitR * sin(phi) * sin(theta),
    orbitR * cos(phi)
  );

  // Spindle deformation: flatten into disk, rotate
  vec3 spindlePos = localPos;
  spindlePos.y *= 0.15; // flatten
  spindlePos = rot * spindlePos;

  // Blend between cloud and spindle
  vec3 finalLocal = mix(localPos, spindlePos, spindleStrength);

  // Add turbulence
  float turb = hash(aOrbitPhase * 1000.0 + uTime) * 0.3 * (1.0 - spindleStrength);
  finalLocal += hash3(aOrbitPhase * 500.0 + uTime * 0.5) * turb;

  vec3 worldPos = attractorPos + finalLocal;

  // Color: base band color mixed with attractor color
  vec3 bandColor = COLORS[bandIdx];
  vec3 attrColor = ATTRACTOR_COLORS[attrIdx];
  vColor = mix(bandColor, attrColor, 0.3);

  // Brightness: glow when spindle forms
  vBrightness = 0.3 + bandPower * 0.7 + spindleStrength * 0.5;

  // Size: larger when spindle forms, but clamped
  float size = uParticleSize * (0.5 + bandPower * 0.5 + spindleStrength * 0.8);

  vec4 mvPosition = modelViewMatrix * vec4(worldPos, 1.0);
  gl_Position = projectionMatrix * mvPosition;
  // Clamp point size to avoid giant particles
  gl_PointSize = clamp(size * (150.0 / -mvPosition.z), 1.0, 8.0);
}
