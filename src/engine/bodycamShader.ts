import { Camera, Effect, PostProcess, Scene } from '@babylonjs/core';
import type { FaceBlurBox, OpticsConfig } from '../types/bodycam';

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
  uniform float uDamage;
  uniform float uSuppression;
  uniform float uIrMode;
  uniform vec2 uTexelSize;

  // Up to 5 real-time soldier face privacy censor blurs: vec4(u, v, radius, active)
  uniform vec4 uBlur0;
  uniform vec4 uBlur1;
  uniform vec4 uBlur2;
  uniform vec4 uBlur3;
  uniform vec4 uBlur4;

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

  // Strong Bodycam facial privacy blur (coarse mosaic + frosted smear covering full face)
  vec3 sampleHeavyBlur(vec2 uv, vec4 blurBox, vec3 baseColor) {
    if (blurBox.w < 0.5) return baseColor;
    vec2 delta = (uv - blurBox.xy) * vec2(uAspect * 0.96, 0.84);
    float dist = length(delta);
    float r = blurBox.z;
    if (dist > r) return baseColor;

    float mask = smoothstep(r, r * 0.28, dist);

    // Coarse pixelation block grid + wide multi-sample smear for complete anonymity
    float block = clamp(r * 0.44, 0.0055, 0.022);
    vec2 blockGrid = vec2(block / max(uAspect, 0.5), block);
    vec2 qUV = (floor(uv / blockGrid) + 0.5) * blockGrid;
    float spread = r * 0.56;

    vec3 acc = vec3(0.0);
    acc += texture2D(textureSampler, clamp(qUV, 0.002, 0.998)).rgb * 0.20;
    acc += texture2D(textureSampler, clamp(qUV + vec2(spread, 0.0), 0.002, 0.998)).rgb * 0.12;
    acc += texture2D(textureSampler, clamp(qUV - vec2(spread, 0.0), 0.002, 0.998)).rgb * 0.12;
    acc += texture2D(textureSampler, clamp(qUV + vec2(0.0, spread), 0.002, 0.998)).rgb * 0.12;
    acc += texture2D(textureSampler, clamp(qUV - vec2(0.0, spread), 0.002, 0.998)).rgb * 0.12;
    acc += texture2D(textureSampler, clamp(qUV + vec2(spread * 0.72, spread * 0.72), 0.002, 0.998)).rgb * 0.08;
    acc += texture2D(textureSampler, clamp(qUV + vec2(-spread * 0.72, spread * 0.72), 0.002, 0.998)).rgb * 0.08;
    acc += texture2D(textureSampler, clamp(qUV + vec2(spread * 0.72, -spread * 0.72), 0.002, 0.998)).rgb * 0.08;
    acc += texture2D(textureSampler, clamp(qUV + vec2(-spread * 0.72, -spread * 0.72), 0.002, 0.998)).rgb * 0.08;

    float blurLuma = dot(acc, vec3(0.299, 0.587, 0.114));
    vec3 frosted = mix(acc, vec3(blurLuma * 0.94), 0.28);

    return mix(baseColor, frosted, mask);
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

    // 1. Radial Chromatic Aberration + sprint/impact/suppression peripheral micro-smear
    float caOffset =
      (0.0014 + 0.0095 * uChromatic) * distSq +
      (uImpact * 0.0045 + uSuppression * 0.0075 + uDamage * 0.006) * dist;
    vec2 dir = normalize(centered + vec2(0.00001));

    vec2 uvR = clamp(baseUV + dir * caOffset, 0.001, 0.999);
    vec2 uvB = clamp(baseUV - dir * caOffset, 0.001, 0.999);

    float r = texture2D(textureSampler, uvR).r;
    float g = texture2D(textureSampler, baseUV).g;
    float b = texture2D(textureSampler, uvB).b;
    vec3 color = vec3(r, g, b);

    // 2. Sample wide neighborhood for CMOS sharpening + sky-highlight halation bleed
    vec2 step1 = uTexelSize * 1.05;
    vec2 step2 = uTexelSize * 5.2;
    vec3 n1 = texture2D(textureSampler, clamp(baseUV + vec2(step1.x, 0.0), 0.001, 0.999)).rgb;
    vec3 n2 = texture2D(textureSampler, clamp(baseUV - vec2(step1.x, 0.0), 0.001, 0.999)).rgb;
    vec3 n3 = texture2D(textureSampler, clamp(baseUV + vec2(0.0, step1.y), 0.001, 0.999)).rgb;
    vec3 n4 = texture2D(textureSampler, clamp(baseUV - vec2(0.0, step1.y), 0.001, 0.999)).rgb;
    vec3 sharpAvg = (n1 + n2 + n3 + n4) * 0.25;
    color += clamp(color - sharpAvg, vec3(-0.18), vec3(0.18)) * 0.34;

    // Apply tight facial privacy blur on visible allies
    color = sampleHeavyBlur(baseUV, uBlur0, color);
    color = sampleHeavyBlur(baseUV, uBlur1, color);
    color = sampleHeavyBlur(baseUV, uBlur2, color);
    color = sampleHeavyBlur(baseUV, uBlur3, color);
    color = sampleHeavyBlur(baseUV, uBlur4, color);

    // Subtle overcast highlight bloom/halation around dark tree silhouettes against bright sky
    vec3 b1 = texture2D(textureSampler, clamp(baseUV + vec2(step2.x, step2.y), 0.001, 0.999)).rgb;
    vec3 b2 = texture2D(textureSampler, clamp(baseUV + vec2(-step2.x, step2.y), 0.001, 0.999)).rgb;
    vec3 b3 = texture2D(textureSampler, clamp(baseUV + vec2(step2.x, -step2.y), 0.001, 0.999)).rgb;
    vec3 b4 = texture2D(textureSampler, clamp(baseUV + vec2(-step2.x, -step2.y), 0.001, 0.999)).rgb;
    vec3 haloAvg = (b1 + b2 + b3 + b4) * 0.25;
    float haloLuma = dot(haloAvg, vec3(0.299, 0.587, 0.114));
    vec3 bloom = max(haloAvg - vec3(0.64), vec3(0.0)) * smoothstep(0.60, 0.93, haloLuma);
    color += bloom * 0.24;

    // 3. Bleak desaturated tactical bodycam color grade with realistic shadow depth
    float luma = dot(color, vec3(0.299, 0.587, 0.114));
    vec3 desaturated = mix(vec3(luma), color, 0.76);
    vec3 shadowGrade = mix(vec3(0.91, 0.94, 0.99), vec3(1.02, 1.00, 0.96), smoothstep(0.10, 0.72, luma));
    color = desaturated * shadowGrade;
    color = pow(max(color, vec3(0.0)), vec3(1.07));
    color = acesToneGrade(color * 1.15);

    if (uIrMode > 0.01) {
      float irLuma = dot(color, vec3(0.25, 0.65, 0.10));
      vec3 irColor = vec3(irLuma * 0.85, irLuma * 0.97, irLuma * 0.89);
      irColor = pow(irColor, vec3(0.86)) * 1.16;
      color = mix(color, irColor, uIrMode);
    }

    // 4. Shadow-weighted CMOS sensor grain
    float noise = hash12(gl_FragCoord.xy + vec2(fract(uTime * 19.37) * 512.0, fract(uTime * 7.13) * 512.0)) - 0.5;
    float shadowWeight = mix(1.50, 0.38, clamp(luma, 0.0, 1.0));
    float grainStrength = (0.013 + uGrain * 0.068) * shadowWeight * (1.0 + uIrMode * 0.65);
    color += noise * grainStrength;

    float scan = sin(vUV.y * 720.0 + uTime * 12.0) * 0.003 * (0.3 + uGrain * 0.7);
    color -= scan;

    // 5. Optical lens housing vignette + adrenaline/wound blood shock
    float vigRadius = length(aspectCentered * vec2(0.84, 1.0));
    float vignetteFactor = smoothstep(0.38, 1.14, vigRadius);
    float vigDarken = 1.0 - vignetteFactor * (0.32 + uVignette * 0.56 + uSuppression * 0.24);
    color *= clamp(vigDarken, 0.07, 1.0);

    if (uDamage > 0.01) {
      float edgeMask = smoothstep(0.28, 1.02, vigRadius) * clamp(uDamage, 0.0, 1.0);
      color = mix(color, vec3(0.42, 0.02, 0.02), edgeMask * 0.62);
      float pulse = 0.5 + 0.5 * sin(uTime * 7.5);
      color *= 1.0 - edgeMask * 0.22 * pulse;
    }

    gl_FragColor = vec4(clamp(color, 0.0, 1.0), 1.0);
  }
`;

export interface BodycamPostProcessHandle {
  postProcess: PostProcess;
  update: (
    timeSec: number,
    impactAmount: number,
    config: OpticsConfig,
    faceBlurs?: FaceBlurBox[],
    damageAmount?: number,
    suppressionAmount?: number
  ) => void;
  dispose: () => void;
}

const EMPTY_BLUR: FaceBlurBox = { u: 0, v: 0, radius: 0, active: 0 };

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
  let currentDamage = 0;
  let currentSuppression = 0;
  let activeConfig = { ...initialConfig };
  let activeBlurs: FaceBlurBox[] = [EMPTY_BLUR, EMPTY_BLUR, EMPTY_BLUR];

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
      'uDamage',
      'uSuppression',
      'uIrMode',
      'uTexelSize',
      'uBlur0',
      'uBlur1',
      'uBlur2',
      'uBlur3',
      'uBlur4',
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
    effect.setFloat('uDamage', currentDamage);
    effect.setFloat('uSuppression', currentSuppression);
    effect.setFloat('uIrMode', activeConfig.irNightMode ? 1.0 : 0.0);
    effect.setFloat2('uTexelSize', 1.0 / w, 1.0 / h);

    const b0 = activeBlurs[0] ?? EMPTY_BLUR;
    const b1 = activeBlurs[1] ?? EMPTY_BLUR;
    const b2 = activeBlurs[2] ?? EMPTY_BLUR;
    const b3 = activeBlurs[3] ?? EMPTY_BLUR;
    const b4 = activeBlurs[4] ?? EMPTY_BLUR;
    effect.setFloat4('uBlur0', b0.u, b0.v, b0.radius, b0.active);
    effect.setFloat4('uBlur1', b1.u, b1.v, b1.radius, b1.active);
    effect.setFloat4('uBlur2', b2.u, b2.v, b2.radius, b2.active);
    effect.setFloat4('uBlur3', b3.u, b3.v, b3.radius, b3.active);
    effect.setFloat4('uBlur4', b4.u, b4.v, b4.radius, b4.active);
  };

  return {
    postProcess,
    update(
      timeSec: number,
      impactAmount: number,
      config: OpticsConfig,
      faceBlurs?: FaceBlurBox[],
      damageAmount = 0,
      suppressionAmount = 0
    ) {
      currentTime = timeSec;
      currentImpact = impactAmount;
      currentDamage = damageAmount;
      currentSuppression = suppressionAmount;
      activeConfig = config;
      if (faceBlurs) {
        activeBlurs = faceBlurs;
      }
    },
    dispose() {
      postProcess.dispose(camera);
    },
  };
}
