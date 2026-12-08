import './DropDownButton.css'
import SpinnerButton from './SpinnerButton'
import { FontAwesomeIcon } from '@fortawesome/react-fontawesome'
import React from 'react'
import DropDown from './DropDown'
import './buttons.css'

interface DropDownButtonProps extends Omit<
  React.ComponentProps<typeof SpinnerButton>,
  'onClick' | 'label' | 'style' | 'className' | 'size' | 'icon' | 'loading' | 'disabled'
> {
  className?: string
  buttonClassName?: string
  icon?: string
  popupAbove?: boolean
  label?: React.ReactNode
  loading?: boolean | string | number | null
  loadingLabel?: React.ReactNode
  disabled?: boolean | string | number | null
  popupDisabled?: boolean | string | number | null
  children?: React.ReactNode
  size?: string
  style?: React.CSSProperties
  buttonStyle?: React.CSSProperties
  onClick?: (e: React.MouseEvent<HTMLButtonElement>) => void
  popupClassName?: string
  popupStyle?: React.CSSProperties
  open?: boolean
  openOnHover?: boolean
  onOpenChanged?: (open: boolean) => void
}

const DropDownButton = (props: DropDownButtonProps) => {
  const {
    className,
    buttonClassName,
    icon,
    popupAbove,
    label,
    loading = false,
    loadingLabel,
    disabled = false,
    // Whether the popup is unavailable too. Defaults to `disabled`; pass it separately to keep an open popup open
    // (and usable) while only the buttons are disabled.
    popupDisabled = disabled,
    children,
    size = 'small',
    style = {},
    buttonStyle,
    onClick,
    popupClassName,
    popupStyle,
    open,
    openOnHover,
    onOpenChanged,
    ...rest
  } = props

  return (
    <span className={`${className || ''}`} style={{ display: 'flex', ...style }}>
      <SpinnerButton
        className={`button-drop_down-left ${buttonClassName}`}
        {...{ loading, loadingLabel, disabled, size, style: buttonStyle, icon }}
        {...rest}
        disabled={disabled}
        onClick={(e: React.MouseEvent<HTMLButtonElement>) => {
          onClick && onClick(e)
        }}
      >
        <span className={'button-push_button_label'}>{label}</span>
      </SpinnerButton>
      <DropDown
        open={open}
        openOnHover={openOnHover}
        onOpenChanged={onOpenChanged}
        disabled={popupDisabled as boolean | undefined}
        anchor={
          <button
            disabled={(disabled || loading) as boolean}
            className={`button button-push_button button-push_button-${size} button-push_button-primary button-drop_down-right`}
            style={{
              borderTopLeftRadius: 0,
              borderBottomLeftRadius: 0,
              position: 'relative',
              height: '100%',
              display: 'flex',
              alignItems: 'center',
            }}
          >
            <FontAwesomeIcon icon="caret-down" />
          </button>
        }
        popupStyle={{ ...popupStyle }}
        popupClassName={`${popupClassName}`}
        popupAbove={popupAbove}
      >
        {children}
      </DropDown>
    </span>
  )
}

export default DropDownButton
