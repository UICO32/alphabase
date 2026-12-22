import { lazy, Suspense, type ComponentProps } from 'react'

const Dialog = lazy(() => import('./ImageOcrDialog').then(module => ({ default: module.ImageOcrDialog })))

export function LazyImageOcrDialog(props: ComponentProps<typeof Dialog>) {
  return (
    <Suspense fallback={null}>
      <Dialog {...props} />
    </Suspense>
  )
}
