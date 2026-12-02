import ScheduleService from '../../../vendor/deepseek-harness/packages/schedule/schedule/lib/index.js';

export default class PrewarmSchedule extends ScheduleService {
  #active = false;

  constructor(ctx, config) {
    super(ctx, config);
    // The pinned native service installs its runtime asynchronously before arming it.
    // Keep its task storage and management APIs available while dispatch is paused.
    if (!Object.hasOwn(this, 'runtime') || this.runtime !== undefined) {
      throw new Error('UNSUPPORTED_PREWARM_SCHEDULER');
    }
    let runtime;
    Object.defineProperty(this, 'runtime', {
      get: () => runtime,
      set: value => {
        const requestDrive = value.requestDrive.bind(value);
        value.requestDrive = () => { if (this.#active) requestDrive(); };
        runtime = value;
      },
    });
  }

  resumeDispatch = () => {
    if (this.#active) return;
    this.#active = true;
    this.runtime?.requestDrive();
  };
}
