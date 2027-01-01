import request from 'supertest'
import { describe, vi } from 'vitest'
import { ApolloDriver, type ApolloDriverConfig } from '@nestjs/apollo'
import { Injectable } from '@nestjs/common'
import { GraphQLModule, Parent, Query, ResolveField, Resolver } from '@nestjs/graphql'
import { type NestExpressApplication } from '@nestjs/platform-express'
import { Test } from '@nestjs/testing'
import { DataloaderFactory, DataloaderModule, Loader, type LoaderFrom } from '@strv/nestjs-dataloader'

describe('DataloaderInterceptor', it => {
  it('reuses loaded keys across field resolvers with interceptors enabled, but not across requests', async t => {
    interface Item {
      id: string
    }

    @Injectable()
    class SampleLoaderFactory extends DataloaderFactory<string, Item> {
      load = vi.fn(async (keys: string[]) => await Promise.resolve(keys.map(id => ({ id }))))
      id = (item: Item) => item.id
    }

    @Resolver('Item')
    class ItemResolver {
      @Query('item')
      async item(@Loader(SampleLoaderFactory) loader: LoaderFrom<SampleLoaderFactory>) {
        return await loader.load('42')
      }

      @ResolveField('first')
      async first(@Parent() item: Item, @Loader(SampleLoaderFactory) loader: LoaderFrom<SampleLoaderFactory>) {
        return await loader.load(item.id)
      }

      @ResolveField('second')
      async second(@Parent() item: Item, @Loader(SampleLoaderFactory) loader: LoaderFrom<SampleLoaderFactory>) {
        return await loader.load(item.id)
      }
    }

    const module = await Test.createTestingModule({
      imports: [
        DataloaderModule.forRoot(),
        GraphQLModule.forRoot<ApolloDriverConfig>({
          driver: ApolloDriver,
          typeDefs: `
            type Query { item: Item! }
            type Item { id: ID!, first: Item!, second: Item! }
          `,
          fieldResolverEnhancers: ['interceptors'],
        }),
      ],
      providers: [SampleLoaderFactory, ItemResolver],
    }).compile()
    const app = module.createNestApplication<NestExpressApplication>()
    t.onTestFinished(async () => await app.close())
    await app.init()

    const factory = module.get(SampleLoaderFactory)

    const query = async () => {
      const response = await request(app.getHttpServer())
        .post('/graphql')
        .send({ query: '{ item { id first { id second { id } } second { id } } }' })

      t.expect(response.status).toBe(200)
      t.expect(response.body).toEqual({
        data: {
          item: {
            id: '42',
            first: { id: '42', second: { id: '42' } },
            second: { id: '42' },
          },
        },
      })
    }

    await query()
    // All resolvers share the request's cache, so key '42' is loaded in just one batch.
    t.expect(factory.load.mock.calls.map(([keys]) => keys)).toEqual([['42']])

    await query()
    // The second request has a fresh cache, adding one more batch for key '42'.
    // This makes sure that dataloaders are not shared between requests.
    t.expect(factory.load.mock.calls.map(([keys]) => keys)).toEqual([['42'], ['42']])
  })
})
