import { Composition } from 'remotion';
import { GreenTechDemo } from './GreenTechDemo';
import timeline from './timeline.json';

// Длительность и сцены берутся из src/timeline.json, который собирает `npm run demo:edit`
// из настоящей записи продукта (demo/output/playwright/take.json).
export const RemotionRoot: React.FC = () => {
  return (
    <Composition
      id="GreenTechDemo"
      component={GreenTechDemo}
      durationInFrames={timeline.durationInFrames}
      fps={timeline.fps}
      width={timeline.width}
      height={timeline.height}
    />
  );
};
