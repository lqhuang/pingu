import type { AssetBundler } from './types.ts'

export interface AssetGroup extends AssetBundler {
  root: string
  project: string
  entries: { source: string; url: string }[]
}

export interface AssetServer {
  origin: string
  paths: Map<string, string>
  close(): Promise<void>
}

export function assetHost(name: AssetBundler['name']): Promise<{
  build(group: AssetGroup, directory: string): Promise<void>
  start(
    group: AssetGroup,
    prefix: string,
    directory: string,
  ): Promise<AssetServer>
}> {
  switch (name) {
    case 'vite':
      return import('./asset-vite.ts')
    case 'webpack':
      return import('./asset-webpack.ts')
    case 'parcel':
      return import('./asset-parcel.ts')
  }
}
