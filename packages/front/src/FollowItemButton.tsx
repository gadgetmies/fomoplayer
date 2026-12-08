import { FontAwesomeIcon } from '@fortawesome/react-fontawesome'
import SpinnerButton from './SpinnerButton'
import React, { Component } from 'react'

interface FollowItemButtonProps extends Omit<React.HTMLAttributes<HTMLDivElement>, 'id' | 'onClick'> {
  id?: number | string
  name?: string
  storeName: string
  type?: string
  url?: string
  img?: string | null
  disabled?: boolean
  loading?: boolean
  onClick?: React.MouseEventHandler<HTMLDivElement>
}

class FollowItemButton extends Component<FollowItemButtonProps> {
  constructor(props: FollowItemButtonProps) {
    super(props)
  }

  render() {
    const { id, name, storeName, type, url, img, disabled, loading, onClick, ...rest } = this.props
    return (
      <div
        style={{ margin: 4, padding: 4, background: 'black', borderRadius: 4, textAlign: 'center' }}
        onClick={onClick}
        {...rest}
      >
        <a
          href={url}
          target="_blank"
          rel="noopener noreferrer"
          onClick={(e) => e.stopPropagation()}
          title={'Check details from store'}
          style={{ position: 'relative', height: 100, width: 100, display: 'block', margin: 'auto' }}
        >
          {img ? (
            <img src={img} style={{ height: '100%', width: '100%', objectFit: 'cover' }} />
          ) : (
            <span
              className="follow-item-placeholder"
              style={{
                height: '100%',
                width: '100%',
                display: 'flex',
                alignItems: 'center',
                justifyContent: 'center',
              }}
            >
              <span aria-hidden="true" className={`store-icon store-icon-${storeName}`} />
            </span>
          )}
          <FontAwesomeIcon icon="external-link-alt" style={{ position: 'absolute', right: 5, bottom: 5 }} />
        </a>
        <div
          style={{
            margin: '2px 4px 6px 4px',
            textOverflow: 'ellipsis',
            width: 100,
            overflow: 'hidden',
          }}
        >
          {name}
        </div>
        <SpinnerButton
          className="button button-push_button-small button-push_button-primary"
          loading={loading}
          disabled={disabled}
          data-onboarding-id="follow-button"
        >
          <span aria-hidden="true" className={`store-icon store-icon-${storeName}`} /> Follow
        </SpinnerButton>
      </div>
    )
  }
}

export default FollowItemButton
