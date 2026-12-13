import type { ButtonHTMLAttributes } from 'react'
import Icon from './Icon'
export default function Button({
  children,
  variant = 'primary',
  icon,
  type = 'button',
  ...props
}: ButtonHTMLAttributes<HTMLButtonElement> & {
  variant?: string
  icon?: string
}) {
  return (
    <button type={type} className={`button button-${variant}`} {...props}>
      {icon && <Icon name={icon} size={17} />} {children}
    </button>
  )
}
