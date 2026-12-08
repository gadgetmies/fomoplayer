import React, { Component } from 'react'
import Spinner from './Spinner'
import type { IconProp } from '@fortawesome/fontawesome-svg-core'
import { FontAwesomeIcon } from '@fortawesome/react-fontawesome'
import './buttons.css'

interface SpinnerButtonProps extends Omit<React.ButtonHTMLAttributes<HTMLButtonElement>, 'children' | 'disabled'> {
  label?: React.ReactNode
  // Callers pass truthy/falsy values (ids, strings, null) as well as booleans
  disabled?: boolean | string | number | null
  loading?: boolean | string | number | null
  loadingLabel?: React.ReactNode
  icon?: IconProp | string
  children?: React.ReactNode
  size?: string
}

class SpinnerButton extends Component<SpinnerButtonProps> {
  static defaultProps = {
    size: 'small',
  }

  render() {
    const { className, label, loading, loadingLabel, disabled, icon, children, size, style, onClick, ...rest } =
      this.props

    return (
      <button
        type="submit"
        disabled={(disabled || loading) as boolean}
        className={`button button-push_button button-push_button-${size} button-push_button-primary ${className || ''}`}
        style={style}
        onClick={onClick}
        {...rest}
      >
        {loading ? <Spinner size={'small'} /> : icon && <FontAwesomeIcon icon={icon as IconProp} />}
        {loading || icon ? ' ' : null}
        {children !== undefined ? children : loading ? loadingLabel : label}
      </button>
    )
  }
}

export default SpinnerButton
