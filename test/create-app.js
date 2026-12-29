import { Test } from '@nestjs/testing';
import { AppModule } from '../src/app.module.js';
import { setupApp } from '../src/setup.js';
export async function createApp() {
    const app = (await Test.createTestingModule({ imports: [AppModule] }).compile()).createNestApplication({ logger: false });
    setupApp(app);
    return app.init();
}
//# sourceMappingURL=create-app.js.map