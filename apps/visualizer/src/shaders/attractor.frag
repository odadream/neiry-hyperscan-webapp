// Attractor core fragment shader — tech-noir orb with internal glow

varying vec3 vColor;
varying float vIntensity;
varying vec3 vWorldPos;

uniform float uTime;
uniform vec3 uCameraPos;

void main() {
  vec3 viewDir = normalize(uCameraPos - vWorldPos);

  // Fresnel rim lighting
  vec3 normal = normalize(cross(dFdx(vWorldPos), dFdy(vWorldPos)));
  float fresnel = pow(1.0 - abs(dot(viewDir, normal)), 3.0);

  // Internal structure — concentric rings
  float rings = sin(length(vWorldPos) * 20.0 - uTime * 3.0) * 0.5 + 0.5;

  // Core + rim + rings
  vec3 color = vColor * vIntensity * 0.5;
  color += vColor * fresnel * 2.0;
  color += vColor * rings * 0.3 * vIntensity;

  // Tech noir: subtle cyan fringe
  color += vec3(0.0, 0.5, 0.8) * fresnel * 0.5;

  gl_FragColor = vec4(color, 0.9 + fresnel * 0.1);
}
