import { Camera, Effect, PostProcess, Scene } from '@babylonjs/core';
import type { OpticsConfig } from '../types/bodycam';

const BODYCAM_FRAGMENT_SHADER = `
  varying vec2 vUV;
  uniform sampler2D textureSampler;

  uniform float uTime;
  uniform float uAspect;
  uniform float uDistortion;
  uniform float uChromatic;
  uniform float uGrain;
  uniform float uVignette;
  uniform float uImpact;
  uniform float uIrMode;
  uniform vec2 uTexelSize;

  float hash12(vec2 p) {
    vec3 p3 = fract(vec3(p.xyx) * 0.1031);
    p3 += dot(p3, p3.yzx + 33.33);
    return fract((p3.x + p3.y) * p3.z);
  }

  vec2 distortUV(vec2 uv, float k) {
    vec2 centered = uv - 0.5;
    vec2 aspectPos = vec2(centered.x * uAspect, centered.y);
    float r2 = dot(aspectPos, aspectPos);
    float edgeScale = 1.0 / (1.0 + k * (0.25 * uAspect * uAspect + 0.25) * 0.42);
    float factor = (1.0 + k * r2 + (k * 0.35) * r2 * r2) * edgeScale;
    return centered * factor + 0.5;
  }

  vec3 acesToneGrade(vec3 x) {
    float a = 2.51;
    float b = 0.03;
    float c = 2.43;
    float d = 0.59;
    float e = 0.14;
    return clamp((x * (a * x + b)) / (x * (c * x + d) + e), 0.0, 1.0);
  }

  void main(void) {
    vec2 baseUV = distortUV(vUV, uDistortion);

    if (baseUV.x < 0.001 || baseUV.x > 0.999 || baseUV.y < 0.001 || baseUV.y > 0.999) {
      gl_FragColor = vec4(0.012, 0.012, 0.015, 1.0);
      return;
    }

    vec2 centered = vUV - 0.5;
    vec2 aspectCentered = vec2(centered.x * uAspect, centered.y);
    float distSq = dot(aspectCentered, aspectCentered);
    float dist = sqrt(distSq);

    // 1. Radial Chromatic Aberration + sprint/impact peripheral micro-smear
    float caOffset = (0.0014 + 0.0095 * uChromatic) * distSq + uImpact * 0.0045 * dist;
    vec2 dir = normalize(centered + vec2(0.00001));

    vec2 uvR = clamp(baseUV + dir * caOffset, 0.001, 0.999);
    vec2 uvB = clamp(baseUV - dir * caOffset, 0.001, 0.999);

    float r = texture2D(textureSampler, uvR).r;
    float g = texture2D(textureSampler, baseUV).g;
    float b = texture2D(textureSampler, uvB).b;
    vec3 color = vec3(r, g, b);

    // 2. Sample wide neighborhood for CMOS sharpening + sky-highlight halation bleed
    vec2 step1 = uTexelSize * 1.1;
    vec2 step2 = uTexelSize * 5.5;
    vec3 n1 = texture2D(textureSampler, clamp(baseUV + vec2(step1.x, 0.0), 0.001, 0.999)).rgb;
    vec3 n2 = texture2D(textureSampler, clamp(baseUV - vec2(step1.x, 0.0), 0.001, 0.999)).rgb;
    vec3 n3 = texture2D(textureSampler, clamp(baseUV + vec2(0.0, step1.y), 0.001, 0.999)).rgb;
    vec3 n4 = texture2D(textureSampler, clamp(baseUV - vec2(0.0, step1.y), 0.001, 0.999)).rgb;
    vec3 sharpAvg = (n1 + n2 + n3 + n4) * 0.25;
    color += (color - sharpAvg) * 0.26;

    // Subtle overcast highlight bloom/halation around dark tree silhouettes against bright sky
    vec3 b1 = texture2D(textureSampler, clamp(baseUV + vec2(step2.x, step2.y), 0.001, 0.999)).rgb;
    vec3 b2 = texture2D(textureSampler, clamp(baseUV + vec2(-step2.x, step2.y), 0.001, 0.999)).rgb;
    vec3 b3 = texture2D(textureSampler, clamp(baseUV + vec2(step2.x, -step2.y), 0.001, 0.999)).rgb;
    vec3 b4 = texture2D(textureSampler, clamp(baseUV + vec2(-step2.x, -step2.y), 0.001, 0.999)).rgb;
    vec3 haloAvg = (b1 + b2 + b3 + b4) * 0.25;
    float haloLuma = dot(haloAvg, vec3(0.299, 0.587, 0.114));
    vec3 bloom = max(haloAvg - vec3(0.62), vec3(0.0)) * smoothstep(0.58, 0.92, haloLuma);
    color += bloom * 0.28;

    // 3. Bleak desaturated tactical bodycam color grade (deep ominous trench shadows)
    float luma = dot(color, vec3(0.299, 0.587, 0.114));
    vec3 desaturated = mix(vec3(luma), color, 0.78);
    // Subtle cold shadow crush & gritty midtone contrast
    vec3 shadowGrade = mix(vec3(0.92, 0.95, 1.00), vec3(1.02, 1.00, 0.96), smoothstep(0.12, 0.72, luma));
    color = desaturated * shadowGrade;
    color = pow(max(color, vec3(0.0)), vec3(1.06));
    color = acesToneGrade(color * 1.12);

    // Optional IR Night-Vision Monochrome Sensor mode
    if (uIrMode > 0.01) {
      float irLuma = dot(color, vec3(0.25, 0.65, 0.10));
      vec3 irColor = vec3(irLuma * 0.85, irLuma * 0.97, irLuma * 0.89);
      irColor = pow(irColor, vec3(0.86)) * 1.16;
      color = mix(color, irColor, uIrMode);
    }

    // 4. Shadow-weighted CMOS sensor grain + subtle compression flicker
    float noise = hash12(gl_FragCoord.xy + vec2(fract(uTime * 19.37) * 512.0, fract(uTime * 7.13) * 512.0)) - 0.5;
    float shadowWeight = mix(1.55, 0.42, clamp(luma, 0.0, 1.0));
    float grainStrength = (0.014 + uGrain * 0.072) * shadowWeight * (1.0 + uIrMode * 0.65);
    color += noise * grainStrength;

    float scan = sin(vUV.y * 720.0 + uTime * 12.0) * 0.004 * (0.3 + uGrain * 0.7);
    color -= scan;

    // 5. Optical lens housing vignette
    float vigRadius = length(aspectCentered * vec2(0.84, 1.0));
    float vignetteFactor = smoothstep(0.38, 1.14, vigRadius);
    float vigDarken = 1.0 - vignetteFactor * (0.32 + uVignette * 0.56);
    color *= clamp(vigDarken, 0.09, 1.0);

    gl_FragColor = vec4(clamp(color, 0.0, 1.0), 1.0);
  }
`;

export interface BodycamPostProcessHandle {
  postProcess: PostProcess;
  update: (timeSec: number, impactAmount: number, config: OpticsConfig) => void;
  dispose: () => void;
}

export function createBodycamPostProcess(
  camera: Camera,
  scene: Scene,
  initialConfig: OpticsConfig
): BodycamPostProcessHandle {
  if (!Effect.ShadersStore['bodycamFragmentShader']) {
    Effect.ShadersStore['bodycamFragmentShader'] = BODYCAM_FRAGMENT_SHADER;
  }

  let currentTime = 0;
  let currentImpact = 0;
  let activeConfig = { ...initialConfig };

  const postProcess = new PostProcess(
    'bodycamOptics',
    'bodycam',
    [
      'uTime',
      'uAspect',
      'uDistortion',
      'uChromatic',
      'uGrain',
      'uVignette',
      'uImpact',
      'uIrMode',
      'uTexelSize',
    ],
    null,
    1.0,
    camera,
    undefined,
    scene.getEngine()
  );

  postProcess.onApply = (effect) => {
    const engine = scene.getEngine();
    const w = Math.max(1, engine.getRenderWidth());
    const h = Math.max(1, engine.getRenderHeight());
    effect.setFloat('uTime', currentTime);
    effect.setFloat('uAspect', w / h);
    effect.setFloat('uDistortion', activeConfig.lensDistortion * 1.45);
    effect.setFloat('uChromatic', activeConfig.chromaticAberration);
    effect.setFloat('uGrain', activeConfig.sensorGrain);
    effect.setFloat('uVignette', activeConfig.vignette);
    effect.setFloat('uImpact', currentImpact);
    effect.setFloat('uIrMode', activeConfig.irNightMode ? 1.0 : 0.0);
    effect.setFloat2('uTexelSize', 1.0 / w, 1.0 / h);
  };

  return {
    postProcess,
    update(timeSec: number, impactAmount: number, config: OpticsConfig) {
      currentTime = timeSec;
      currentImpact = impactAmount;
      activeConfig = config;
    },
    dispose() {
      postProcess.dispose(camera);
    },
  };
}
