import React from 'react'
import SpinnerButton from './SpinnerButton'

interface ConfirmButtonProps extends Omit<React.ComponentProps<typeof SpinnerButton>, 'onClick' | 'label'> {
  onClick: () => unknown
  label?: React.ReactNode
  confirmLabel?: React.ReactNode
  processingLabel?: React.ReactNode
}

const ConfirmButton = ({ onClick, label, confirmLabel, processingLabel, ...props }: ConfirmButtonProps) => {
  const [confirming, setConfirming] = React.useState(false)
  const [processing, setProcessing] = React.useState(false)
  return (
    <SpinnerButton
      onClick={async () => {
        if (confirming) {
          setProcessing(true)
          await onClick()
          setProcessing(false)
        } else {
          setConfirming(true)
          setTimeout(() => setConfirming(false), 5000)
        }
      }}
      {...props}
    >
      {processing ? processingLabel : confirming ? confirmLabel : label}
    </SpinnerButton>
  )
}

export default ConfirmButton
