"use client"

import EmailContent from './content/EmailContent'
import PopupContent from './content/PopupContent'
import PushContent from './content/PushContent'
import SmsContent from './content/SmsContent'
import WhatsAppContent from './content/WhatsAppContent'
import type { StepProps } from './types'

export default function ContentStep(props: StepProps) {
  switch (props.draft.channel) {
    case 'email': return <EmailContent {...props} />
    case 'sms': return <SmsContent {...props} />
    case 'whatsapp': return <WhatsAppContent {...props} />
    case 'push': return <PushContent {...props} />
    case 'popup': return <PopupContent {...props} />
  }
}
