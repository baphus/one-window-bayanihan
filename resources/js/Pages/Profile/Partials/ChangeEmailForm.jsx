import { useState, useRef, useEffect } from 'react';
import { router, usePage } from '@inertiajs/react';
import PrimaryButton from '@/Components/PrimaryButton';
import InputLabel from '@/Components/InputLabel';
import TextInput from '@/Components/TextInput';
import OtpInput from '@/Components/OtpInput';
import { CardSection as Section } from '@/Components/ui/CardSection';
import { useToast } from '@/Hooks/useToast';

export default function ChangeEmailForm({
    initialStep,
    hint: propHint,
}) {
    const pageProps = usePage().props;
    const toast = useToast();
    const stepFromServer = initialStep || pageProps.email_change_step;
    const hintFromServer = propHint || pageProps.email_change_hint || '';

    const [step, setStep] = useState(stepFromServer || 'start');
    const [password, setPassword] = useState('');
    const [newEmail, setNewEmail] = useState('');
    const [otp, setOtp] = useState('');
    const [processing, setProcessing] = useState(false);
    const [error, setError] = useState('');
    const [otpError, setOtpError] = useState('');
    const [emailError, setEmailError] = useState('');
    const [passwordError, setPasswordError] = useState('');
    const [resendCooldown, setResendCooldown] = useState(0);
    const cooldownInterval = useRef(null);

    // Sync step from server props
    useEffect(() => {
        if (stepFromServer) setStep(stepFromServer);
    }, [stepFromServer]);

    // Reset cooldown when entering OTP step
    useEffect(() => {
        if (step === 'otp') {
            setResendCooldown(30);
        }
    }, [step]);

    // Cooldown timer
    useEffect(() => {
        if (resendCooldown > 0) {
            cooldownInterval.current = setInterval(() => {
                setResendCooldown((prev) => prev - 1);
            }, 1000);
        }
        return () => {
            if (cooldownInterval.current) {
                clearInterval(cooldownInterval.current);
                cooldownInterval.current = null;
            }
        };
    }, [resendCooldown > 0]);

    function handleInit(e) {
        e.preventDefault();
        setStep('new-email');
    }

    function handleSendOtp(e) {
        e.preventDefault();
        setPasswordError('');
        setEmailError('');
        const emailInput = document.getElementById('new_email');
        if (!emailInput.checkValidity()) {
            setEmailError(emailInput.validity.valueMissing ? 'Email is required.' : 'Please provide a valid email address.');
            emailInput.focus();
            return;
        }
        setProcessing(true);

        router.post(route('profile.email-change.send-otp'), {
            password,
            new_email: newEmail,
        }, {
            onError: (errors) => {
                setProcessing(false);
                if (errors.password) setPasswordError(errors.password);
                if (errors.new_email) setEmailError(errors.new_email);
            },
            onFinish: () => setProcessing(false),
        });
    }

    function handleVerifyOtp(e) {
        e.preventDefault();
        const otpValue = otp;

        if (otpValue.length !== 6) {
            setOtpError('Please enter the complete 6-digit code.');
            return;
        }

        setProcessing(true);

        router.post(route('profile.email-change.verify-otp'), {
            new_email: newEmail,
            otp: otpValue,
        }, {
            preserveState: true,
            onError: (errors) => {
                const message = errors.otp || 'That verification code was not accepted. Please check the latest code and try again.';
                setOtpError(message);
                toast.error(message);
                setProcessing(false);
            },
            onFinish: () => setProcessing(false),
        });
    }

    function handleResendOtp(e) {
        e.preventDefault();
        if (resendCooldown > 0) return;

        setProcessing(true);
        setOtpError('');

        router.post(route('profile.email-change.send-otp'), {
            password,
            new_email: newEmail,
        }, {
            onSuccess: () => {
                setProcessing(false);
                setResendCooldown(30);
                setOtp('');
            },
            onError: (errors) => {
                setProcessing(false);
                setOtpError(errors.new_email || 'Failed to resend OTP. Please try again.');
            },
        });
    }

    // Step: start — collapsed card with a button to initiate the flow
    if (step === 'start') {
        return (
            <Section
                title="Change Email"
                description="Update your email address associated with your account."
                className="border-t-2 border-t-slate-200 pt-6"
            >
                <p className="text-sm text-slate-600">
                    Your email address is used for account notifications and password recovery.
                </p>
                <div className="flex items-center gap-4 border-t border-slate-200 pt-5">
                    <PrimaryButton onClick={handleInit}>
                        Change Email
                    </PrimaryButton>
                </div>
            </Section>
        );
    }

    // Step: new-email — password confirmation + new email input
    if (step === 'new-email') {
        return (
            <Section
                title="Change Email Address"
                description="Enter your current password and new email address to begin."
                className="border-t-2 border-t-slate-200 pt-6"
            >
                <div>
                    <InputLabel htmlFor="current_password" value={<>Current Password <span aria-hidden="true" className="text-red-600">*</span><span className="sr-only"> Required</span></>} />
                    <TextInput
                        id="current_password"
                        type="password"
                        className="mt-1 block w-full"
                        value={password}
                        onChange={(e) => setPassword(e.target.value)}
                        autoComplete="current-password"
                        required
                    />
                    {passwordError && (
                        <p className="mt-2 text-sm text-red-600">{passwordError}</p>
                    )}
                    <p className="mt-2 text-xs text-slate-500">Enter your current password.</p>
                </div>

                <div>
                    <InputLabel htmlFor="new_email" value="New Email Address" />
                    <TextInput
                        id="new_email"
                        type="email"
                        className="mt-1 block w-full"
                        value={newEmail}
                        onChange={(e) => { setNewEmail(e.target.value); setEmailError(''); }}
                        onInvalid={(e) => e.preventDefault()}
                        aria-invalid={Boolean(emailError)}
                        aria-describedby={emailError ? 'new-email-error' : undefined}
                        autoComplete="email"
                        required
                    />
                    {emailError && (
                        <p id="new-email-error" className="mt-2 text-sm text-red-600">{emailError}</p>
                    )}
                </div>

                <div className="flex items-center gap-4 border-t border-slate-200 pt-5">
                    <PrimaryButton onClick={handleSendOtp} disabled={processing}>
                        {processing ? 'Sending...' : 'Send Verification Code'}
                    </PrimaryButton>
                </div>
            </Section>
        );
    }

    // Step: otp — OTP verification
    if (step === 'otp') {
        return (
            <Section
                title="Verify New Email"
                description={
                    hintFromServer
                        ? `Code sent to: ${hintFromServer}`
                        : 'Enter the verification code sent to your new email.'
                }
                className="border-t-2 border-t-slate-200 pt-6"
            >
                <div>
                    <OtpInput
                        id="email-change-otp"
                        label="Verification Code"
                        value={otp}
                        onChange={(value) => { setOtp(value); setOtpError(''); }}
                        error={otpError}
                        disabled={processing}
                    />
                </div>

                <div className="flex items-center justify-between">
                    <PrimaryButton onClick={handleVerifyOtp} disabled={processing}>
                        {processing ? 'Verifying...' : 'Verify'}
                    </PrimaryButton>

                    <button
                        type="button"
                        onClick={handleResendOtp}
                        disabled={resendCooldown > 0 || processing}
                        className="text-sm font-semibold text-primary transition-colors disabled:cursor-not-allowed disabled:opacity-50"
                    >
                        {resendCooldown > 0 ? (
                            <span className="text-slate-500">
                                Resend in {resendCooldown}s
                            </span>
                        ) : (
                            <span className="hover:text-primary/80 underline underline-offset-2">
                                Resend Code
                            </span>
                        )}
                    </button>
                </div>
            </Section>
        );
    }

    return null;
}
