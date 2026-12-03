import { Camera, Effect, PostProcess, Scene, Texture } from '@babylonjs/core';
import '@babylonjs/core/Rendering/depthRendererSceneComponent';
import { detectTouchDevice, type FaceBlurBox, type OpticsConfig } from '../types/bodycam';

const BODYCAM_FRAGMENT_SHADER = `
  varying vec2 vUV;
  uniform sampler2D textureSampler;
  #ifdef HAS_DEPTH
    uniform sampler2D uDepthSampler;
  #endif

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
  uniform float uBlurCount;
  uniform float uCamMaxZ;
  uniform vec2 uTexelSize;

  // Up to 8 oriented rectangular eye-censor bars:
  // uBlurSegK  = vec4(u1, v1, u2, v2) endpoints across enemy eye line
  // uBlurMetaK = vec4(halfH, halfH, active, strength)
  uniform vec4 uBlurSeg0;
  uniform vec4 uBlurSeg1;
  uniform vec4 uBlurSeg2;
  uniform vec4 uBlurSeg3;
  uniform vec4 uBlurSeg4;
  uniform vec4 uBlurSeg5;
  uniform vec4 uBlurSeg6;
  uniform vec4 uBlurSeg7;

  uniform vec4 uBlurMeta0;
  uniform vec4 uBlurMeta1;
  uniform vec4 uBlurMeta2;
  uniform vec4 uBlurMeta3;
  uniform vec4 uBlurMeta4;
  uniform vec4 uBlurMeta5;
  uniform vec4 uBlurMeta6;
  uniform vec4 uBlurMeta7;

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

  void evalEyeCensorRect(
    vec2 uv,
    vec4 seg,
    vec4 meta,
    inout float eyeMask,
    inout vec2 eyeP1,
    inout vec2 eyeDir,
    inout float eyeLen,
    inout float eyeHalfH,
    inout float eyeStrength
  ) {
    float str = clamp(meta.w, 0.0, 1.0);
    if (meta.z < 0.5 || str <= 0.01) return;

    vec2 aspScale = vec2(uAspect, 1.0);
    vec2 p1 = seg.xy * aspScale;
    vec2 p2 = seg.zw * aspScale;
    vec2 ba = p2 - p1;
    float baLen = length(ba);
    if (baLen < 0.0001) return;

    vec2 dir = ba / baLen;
    vec2 perpDir = vec2(-dir.y, dir.x);
    vec2 pa = uv * aspScale - p1;

    float along = dot(pa, dir);
    float perp = abs(dot(pa, perpDir));
    float halfH = max(meta.x, 0.0005);

    float dAlong = max(-along, along - baLen);
    float dPerp = perp - halfH;
    float rectDist = max(dAlong, dPerp);
    float aa = max(uTexelSize.y * 1.15, 0.0004);
    float m = (1.0 - smoothstep(-aa, aa, rectDist)) * str;

    if (m > eyeMask) {
      eyeMask = m;
      eyeP1 = p1;
      eyeDir = dir;
      eyeLen = baLen;
      eyeHalfH = halfH;
      eyeStrength = str;
    }
  }

  // Strong oriented rectangular mosaic censor across enemy eye strip
  vec3 applyStrongEyeCensor(
    vec2 uv,
    vec2 p1,
    vec2 dir,
    float baLen,
    float halfH,
    float mask,
    float strength,
    vec3 baseColor
  ) {
    vec2 aspScale = vec2(uAspect, 1.0);
    vec2 perpDir = vec2(-dir.y, dir.x);
    vec2 pa = uv * aspScale - p1;
    float along = dot(pa, dir);
    float perp = dot(pa, perpDir);

    float cellH = max(halfH * 0.62, 0.0014);
    float cellW = cellH * 1.12;
    float qAlong = (floor(along / cellW) + 0.5) * cellW;
    float qPerp = (floor(perp / cellH) + 0.5) * cellH;
    qAlong = clamp(qAlong, cellW * 0.35, max(cellW * 0.35, baLen - cellW * 0.35));
    qPerp = clamp(qPerp, -halfH * 0.70, halfH * 0.70);

    vec2 qUV = (p1 + dir * qAlong + perpDir * qPerp) / aspScale;
    vec2 spread = vec2(cellW * 0.40 / max(uAspect, 0.5), cellH * 0.40);

    vec3 acc = texture2D(textureSampler, clamp(qUV, 0.002, 0.998)).rgb * 0.32;
    acc += texture2D(textureSampler, clamp(qUV + vec2(spread.x, spread.y), 0.002, 0.998)).rgb * 0.17;
    acc += texture2D(textureSampler, clamp(qUV + vec2(-spread.x, spread.y), 0.002, 0.998)).rgb * 0.17;
    acc += texture2D(textureSampler, clamp(qUV + vec2(spread.x, -spread.y), 0.002, 0.998)).rgb * 0.17;
    acc += texture2D(textureSampler, clamp(qUV + vec2(-spread.x, -spread.y), 0.002, 0.998)).rgb * 0.17;

    float tileLuma = dot(acc, vec3(0.299, 0.587, 0.114));
    float cellNoise = hash12(floor(vec2(along / cellW, perp / cellH)) + vec2(4.3, 11.7));
    vec3 darkBlock = mix(acc * 0.46, vec3(tileLuma * 0.36), 0.62) * (0.82 + 0.32 * cellNoise);
    return mix(baseColor, clamp(darkBlock, 0.0, 1.0), clamp(mask, 0.0, 1.0));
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

    // Sample linear scene depth so close-up enemies render crisp/clean and fade into gritty bodycam look with distance
    float farT = 1.0;
    float farSoftT = 0.0;
    #ifdef HAS_DEPTH
      float depthNorm = clamp(texture2D(uDepthSampler, baseUV).r, 0.0, 1.0);
      float depthM = depthNorm * uCamMaxZ;
      farT = smoothstep(3.5, 22.0, depthM);
      farSoftT = smoothstep(9.0, 34.0, depthM);
    #endif

    // 1. Radial Chromatic Aberration (tamed up close for sharp detail, full at distance)
    float caDepthScale = mix(0.26, 1.0, farT);
    float caOffset =
      (0.0014 + 0.0095 * uChromatic) * distSq * caDepthScale +
      (uImpact * 0.0045 + uSuppression * 0.0075 + uDamage * 0.006) * dist;
    vec2 dir = normalize(centered + vec2(0.00001));

    vec2 uvR = clamp(baseUV + dir * caOffset, 0.001, 0.999);
    vec2 uvB = clamp(baseUV - dir * caOffset, 0.001, 0.999);

    float r = texture2D(textureSampler, uvR).r;
    float g = texture2D(textureSampler, baseUV).g;
    float b = texture2D(textureSampler, uvB).b;
    vec3 color = vec3(r, g, b);

    // 2. Close-up high-frequency clarity sharpening vs distant CMOS softness
    vec2 step1 = uTexelSize * 1.05;
    vec2 step2 = uTexelSize * 5.2;
    vec3 n1 = texture2D(textureSampler, clamp(baseUV + step1, 0.001, 0.999)).rgb;
    vec3 n2 = texture2D(textureSampler, clamp(baseUV - step1, 0.001, 0.999)).rgb;
    vec3 sharpAvg = (n1 + n2) * 0.5;
    float sharpAmt = mix(0.50, 0.28, farT);
    color += clamp(color - sharpAvg, vec3(-0.18), vec3(0.18)) * sharpAmt;
    if (farSoftT > 0.01) {
      color = mix(color, sharpAvg, farSoftT * 0.26);
    }

    // Subtle overcast highlight bloom/halation (mostly on bright distant/sky areas)
    if (max(color.r, max(color.g, color.b)) > 0.50) {
      vec3 b1 = texture2D(textureSampler, clamp(baseUV + step2, 0.001, 0.999)).rgb;
      vec3 b2 = texture2D(textureSampler, clamp(baseUV - step2, 0.001, 0.999)).rgb;
      vec3 haloAvg = (b1 + b2) * 0.5;
      float haloLuma = dot(haloAvg, vec3(0.299, 0.587, 0.114));
      vec3 bloom = max(haloAvg - vec3(0.64), vec3(0.0)) * smoothstep(0.60, 0.93, haloLuma);
      color += bloom * (0.14 + 0.10 * farT);
    }

    // 3. Rich crisp tones up close -> bleak desaturated tactical bodycam color grade at distance
    float luma = dot(color, vec3(0.299, 0.587, 0.114));
    vec3 desaturated = mix(vec3(luma), color, mix(0.92, 0.76, farT));
    vec3 shadowGrade = mix(vec3(0.91, 0.94, 0.99), vec3(1.02, 1.00, 0.96), smoothstep(0.10, 0.72, luma));
    color = desaturated * mix(vec3(1.0), shadowGrade, mix(0.45, 1.0, farT));
    color = pow(max(color, vec3(0.0)), vec3(mix(1.02, 1.07, farT)));
    color = acesToneGrade(color * mix(1.12, 1.15, farT));

    if (uIrMode > 0.01) {
      float irLuma = dot(color, vec3(0.25, 0.65, 0.10));
      vec3 irColor = vec3(irLuma * 0.85, irLuma * 0.97, irLuma * 0.89);
      irColor = pow(irColor, vec3(0.86)) * 1.16;
      color = mix(color, irColor, uIrMode);
    }

    // 4. Shadow-weighted CMOS sensor grain & scanlines (clean up close, full at distance)
    float noise = hash12(gl_FragCoord.xy + vec2(fract(uTime * 19.37) * 512.0, fract(uTime * 7.13) * 512.0)) - 0.5;
    float shadowWeight = mix(1.50, 0.38, clamp(luma, 0.0, 1.0));
    float grainDepthScale = mix(0.22, 1.0, farT);
    float grainStrength = (0.013 + uGrain * 0.068) * shadowWeight * (1.0 + uIrMode * 0.65) * grainDepthScale;
    color += noise * grainStrength;

    float scan = sin(vUV.y * 720.0 + uTime * 12.0) * 0.003 * (0.3 + uGrain * 0.7) * grainDepthScale;
    color -= scan;

    // 4b. Strong rectangular eye censor bar across enemy eyes (zero blur elsewhere)
    if (uBlurCount > 0.5) {
      float eyeMask = 0.0;
      vec2 eyeP1 = vec2(0.0);
      vec2 eyeDir = vec2(1.0, 0.0);
      float eyeLen = 0.0;
      float eyeHalfH = 0.01;
      float eyeStrength = 0.0;

      evalEyeCensorRect(baseUV, uBlurSeg0, uBlurMeta0, eyeMask, eyeP1, eyeDir, eyeLen, eyeHalfH, eyeStrength);
      evalEyeCensorRect(baseUV, uBlurSeg1, uBlurMeta1, eyeMask, eyeP1, eyeDir, eyeLen, eyeHalfH, eyeStrength);
      evalEyeCensorRect(baseUV, uBlurSeg2, uBlurMeta2, eyeMask, eyeP1, eyeDir, eyeLen, eyeHalfH, eyeStrength);
      evalEyeCensorRect(baseUV, uBlurSeg3, uBlurMeta3, eyeMask, eyeP1, eyeDir, eyeLen, eyeHalfH, eyeStrength);
      if (uBlurCount > 4.5) {
        evalEyeCensorRect(baseUV, uBlurSeg4, uBlurMeta4, eyeMask, eyeP1, eyeDir, eyeLen, eyeHalfH, eyeStrength);
        evalEyeCensorRect(baseUV, uBlurSeg5, uBlurMeta5, eyeMask, eyeP1, eyeDir, eyeLen, eyeHalfH, eyeStrength);
        evalEyeCensorRect(baseUV, uBlurSeg6, uBlurMeta6, eyeMask, eyeP1, eyeDir, eyeLen, eyeHalfH, eyeStrength);
        evalEyeCensorRect(baseUV, uBlurSeg7, uBlurMeta7, eyeMask, eyeP1, eyeDir, eyeLen, eyeHalfH, eyeStrength);
      }

      if (eyeMask > 0.004) {
        color = applyStrongEyeCensor(baseUV, eyeP1, eyeDir, eyeLen, eyeHalfH, eyeMask, eyeStrength, color);
      }
    }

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

const EMPTY_BLUR: FaceBlurBox = { u: 0, v: 0, u2: 0, v2: 0, radius: 0, radius2: 0, active: 0, strength: 0 };
const BLUR_SLOT_COUNT = 8;
const BLUR_SEG_UNIFORMS = Array.from({ length: BLUR_SLOT_COUNT }, (_, i) => `uBlurSeg${i}`);
const BLUR_META_UNIFORMS = Array.from({ length: BLUR_SLOT_COUNT }, (_, i) => `uBlurMeta${i}`);

export function createBodycamPostProcess(
  camera: Camera,
  scene: Scene,
  initialConfig: OpticsConfig
): BodycamPostProcessHandle {
  Effect.ShadersStore['bodycamFragmentShader'] = BODYCAM_FRAGMENT_SHADER;

  let currentTime = 0;
  let currentImpact = 0;
  let currentDamage = 0;
  let currentSuppression = 0;
  let activeConfig = initialConfig;
  let activeBlurs: FaceBlurBox[] = [];

  const isMobile = detectTouchDevice();
  const engine = scene.getEngine();
  const caps = engine.getCaps();
  const supportsFloatDepth = !isMobile && Boolean(caps.textureHalfFloatRender || caps.textureFloatRender);
  const depthRenderer = supportsFloatDepth
    ? scene.enableDepthRenderer(camera, false, false, Texture.NEAREST_SAMPLINGMODE, false)
    : null;
  if (depthRenderer) {
    depthRenderer.useOnlyInActiveCamera = true;
    depthRenderer.getDepthMap().refreshRate = 1;
  }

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
      'uBlurCount',
      'uCamMaxZ',
      'uTexelSize',
      ...BLUR_SEG_UNIFORMS,
      ...BLUR_META_UNIFORMS,
    ],
    depthRenderer ? ['uDepthSampler'] : null,
    1.0,
    camera,
    undefined,
    engine,
    false,
    depthRenderer ? '#define HAS_DEPTH 1' : null
  );

  postProcess.samples = isMobile ? 1 : Math.min(4, caps.maxSamples || 1);

  postProcess.onApply = (effect) => {
    const w = Math.max(1, engine.getRenderWidth());
    const h = Math.max(1, engine.getRenderHeight());
    const blurCount = Math.min(BLUR_SLOT_COUNT, activeBlurs.length);
    const uploadLimit = blurCount === 0 ? 0 : Math.min(BLUR_SLOT_COUNT, Math.ceil(blurCount / 4) * 4);

    if (depthRenderer) {
      effect.setTexture('uDepthSampler', depthRenderer.getDepthMap());
    }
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
    effect.setFloat('uBlurCount', blurCount);
    effect.setFloat('uCamMaxZ', Math.max(10, camera.maxZ || 320));
    effect.setFloat2('uTexelSize', 1.0 / w, 1.0 / h);

    for (let i = 0; i < uploadLimit; i++) {
      const b = activeBlurs[i] ?? EMPTY_BLUR;
      const u2 = b.u2 ?? b.u;
      const v2 = b.v2 ?? b.v;
      const r2 = b.radius2 ?? b.radius;
      const strength = b.strength ?? 1.0;
      effect.setFloat4(BLUR_SEG_UNIFORMS[i], b.u, b.v, u2, v2);
      effect.setFloat4(BLUR_META_UNIFORMS[i], b.radius, r2, b.active, strength);
    }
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
      if (depthRenderer) {
        scene.disableDepthRenderer(camera);
      }
      postProcess.dispose(camera);
    },
  };
}

