import { describe, vi } from 'vitest'
import { ExecutionContextHost } from '@nestjs/core/helpers/execution-context-host.js'
import { ModuleRef } from '@nestjs/core'
import { Test } from '@nestjs/testing'
import { of } from 'rxjs'
import { DataloaderInterceptor } from '../src/Dataloader.interceptor.js'
import { DataloaderFactory } from '../src/Dataloader.factory.js'
import { store } from '../src/internal.js'

describe('DataloaderInterceptor', it => {
  it('preserves a populated loader cache across GraphQL resolver contexts for the same request', async t => {
    const module = await Test.createTestingModule({}).compile()
    t.onTestFinished(async () => await module.close())
    const interceptor = new DataloaderInterceptor(module.get(ModuleRef))
    const req = {}
    const context = new ExecutionContextHost([null, {}, { req }, {}])
    context.setType('graphql')
    const nested = new ExecutionContextHost([{}, {}, { req }, {}])
    nested.setType('graphql')
    const next = { handle: vi.fn(() => of(null)) }

    class SampleFactory extends DataloaderFactory<string, string> {
      load = vi.fn(async (keys: string[]) => await Promise.resolve(keys))
      id = (key: string) => key
    }

    interceptor.intercept(context, next)
    const item = store.get(req)
    const factory = new SampleFactory()
    const loader = factory.create(context)
    item?.dataloaders.set(SampleFactory, Promise.resolve(loader))
    await loader.load('42')

    interceptor.intercept(nested, next)
    const reused = await store.get(req)?.dataloaders.get(SampleFactory)
    await reused?.load('42')

    t.expect(reused).toBe(loader)
    t.expect(factory.load).toHaveBeenCalledTimes(1)
    t.expect(next.handle).toHaveBeenCalledTimes(2)
  })

  it('initializes separate stores for different requests', async t => {
    const module = await Test.createTestingModule({}).compile()
    t.onTestFinished(async () => await module.close())
    const interceptor = new DataloaderInterceptor(module.get(ModuleRef))
    const first = {}
    const second = {}
    const next = { handle: () => of(null) }

    interceptor.intercept(new ExecutionContextHost([first]), next)
    interceptor.intercept(new ExecutionContextHost([second]), next)

    t.expect(store.get(first)).toBeDefined()
    t.expect(store.get(second)).toBeDefined()
    t.expect(store.get(first)?.dataloaders).not.toBe(store.get(second)?.dataloaders)
  })

  it('evaluates a custom lifetime once per invocation and preserves its store', async t => {
    const module = await Test.createTestingModule({}).compile()
    t.onTestFinished(async () => await module.close())
    const key = {}
    const lifetime = vi.fn(() => key)
    const interceptor = new DataloaderInterceptor(module.get(ModuleRef), { lifetime })
    const next = { handle: () => of(null) }

    interceptor.intercept(new ExecutionContextHost([{}]), next)
    const first = store.get(key)
    interceptor.intercept(new ExecutionContextHost([{}]), next)

    t.expect(first).toBeDefined()
    t.expect(store.get(key)).toBe(first)
    t.expect(lifetime).toHaveBeenCalledTimes(2)
  })
})
