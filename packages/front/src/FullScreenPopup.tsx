import React, { Component } from 'react'
import { FontAwesomeIcon } from '@fortawesome/react-fontawesome'

interface FullScreenPopupProps {
  open?: boolean
  className?: string
  title?: React.ReactNode
  onCloseClicked: () => void
  children?: React.ReactNode
}

class FullScreenPopup extends Component<FullScreenPopupProps> {
  constructor(props: FullScreenPopupProps) {
    super(props)
  }

  render() {
    return (
      <div
        className="full-screen-popup-container align-center-container"
        onClick={(e) => {
          if (e.target === e.currentTarget) {
            this.props.onCloseClicked()
          }
        }}
        style={{ display: this.props.open ? 'flex' : 'none' }}
      >
        <div className={`full-screen-popup align-center-item ${this.props.className || ''}`}>
          <h1 className="full-screen-popup-title">{this.props.title}</h1>
          <div className="full-screen-popup-close">
            <button onClick={this.props.onCloseClicked} title={'Close popup'}>
              <FontAwesomeIcon icon="times-circle" />
            </button>
          </div>
          <div className={'scroll-container'}>{this.props.children}</div>
        </div>
      </div>
    )
  }
}

export default FullScreenPopup
