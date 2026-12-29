<?php

declare(strict_types=1);

namespace MauticPlugin\ArinoxOutreachBundle\Form\Type;

use Mautic\CoreBundle\Form\Type\YesNoButtonGroupType;
use Symfony\Component\Form\AbstractType;
use Symfony\Component\Form\Extension\Core\Type\IntegerType;
use Symfony\Component\Form\Extension\Core\Type\TextType;
use Symfony\Component\Form\FormBuilderInterface;

/**
 * @extends AbstractType<array<mixed>>
 */
final class FeaturesType extends AbstractType
{
    public function buildForm(FormBuilderInterface $builder, array $options): void
    {
        $builder->add('per_day', IntegerType::class, [
            'label'      => 'New people to start each weekday',
            'label_attr' => ['class' => 'control-label'],
            'attr'       => ['class' => 'form-control', 'min' => 0, 'max' => 50],
            'help'       => 'Each person gets up to three emails. Leave empty for 2.',
            'required'   => false,
        ]);
        $builder->add('paused', YesNoButtonGroupType::class, [
            'label' => 'Pause starting new people',
        ]);
        $builder->add('countries', TextType::class, [
            'label'      => 'Countries you may search',
            'label_attr' => ['class' => 'control-label'],
            'attr'       => ['class' => 'form-control'],
            'help'       => 'Two-letter codes, comma separated. Leave empty for IN, US, GB.',
            'required'   => false,
        ]);
    }
}
