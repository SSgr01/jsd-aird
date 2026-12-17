import { createRequire } from 'node:module'
import { render, type RenderOptions } from '@testing-library/react'
import type { ComponentType, PropsWithChildren, ReactElement } from 'react'

const require = createRequire(import.meta.url)
// Use the same CSS context as Ant Design under both npm and pnpm.
const requireFromAntd = createRequire(require.resolve('antd'))
const { StyleProvider } = requireFromAntd('@ant-design/cssinjs') as {
  StyleProvider: ComponentType<PropsWithChildren<{ mock: 'server' }>>
}

export function renderWithoutAntdStyles(element: ReactElement, options?: Omit<RenderOptions, 'wrapper'>) {
  return render(element, {
    ...options,
    wrapper: ({ children }) => <StyleProvider mock="server">{children}</StyleProvider>,
  })
}
