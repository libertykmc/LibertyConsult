import {
  Children,
  cloneElement,
  isValidElement,
  useId,
  type ReactNode,
  type InputHTMLAttributes,
} from 'react'

export default function Field({
  label,
  children,
  ...props
}: InputHTMLAttributes<HTMLInputElement> & {
  label: string
  children?: ReactNode
}) {
  const generated = useId()
  const id = props.id || generated
  const controls = Children.map(children, (child) =>
    isValidElement<{ id?: string; type?: string }>(child) &&
    typeof child.type === 'string' &&
    ['select', 'input', 'textarea'].includes(child.type) &&
    child.props.type !== 'hidden'
      ? cloneElement(child, { id })
      : child,
  )
  return (
    <div className="field">
      <label htmlFor={id}>{label}</label>
      {children ? controls : <input {...props} id={id} />}
    </div>
  )
}
